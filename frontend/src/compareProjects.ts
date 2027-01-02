import type { SharedBrief } from './compareBusiness'
import type { CompareOutcome, CompareKind } from './compareGenerate'
import type { CompareReport } from './compareReview'
import type { FlowLayout } from './flowLayout'

export type ProjectPreview = { outcome: CompareOutcome; layout?: FlowLayout }
export type ProjectSnapshot = {
  brief: SharedBrief
  previews: ProjectPreview[]
  report?: CompareReport
  selected: CompareKind[]
}
export type ProjectVersion = { name: string; version: number; savedAt: number }
export type BackupVersion = { version: number; savedAt: number; snapshot: ProjectSnapshot }
export type ProjectBackup = { format: 'semantic-sand-project'; schema: 1; name: string; versions: BackupVersion[] }

export async function backupProject(owner: string, name: string): Promise<ProjectBackup> {
  const versions = (await listVersions(owner)).filter(row => row.name === name).sort((a, b) => a.version - b.version)
  if (!versions.length) throw new Error('Empty project')
  const entries = await Promise.all(versions.map(async row => ({
    version: row.version, savedAt: row.savedAt, snapshot: await loadVersion(owner, row),
  })))
  return { format: 'semantic-sand-project', schema: 1, name, versions: entries }
}

export function availableName(name: string, existing: Set<string>, suffix: string) {
  let candidate = name
  for (let index = 1; existing.has(candidate); index++) {
    const ending = ' (' + suffix + ' ' + index + ')'
    const prefix = name.slice(0, 60 - ending.length).replace(/[\uD800-\uDBFF]$/, '')
    candidate = prefix + ending
  }
  return candidate
}

export async function importProject(owner: string, backup: ProjectBackup, suffix: string): Promise<ProjectVersion> {
  if (!owner || !backup.versions.length) throw new Error('Empty project')
  const db = await database()
  try {
    return await new Promise<ProjectVersion>((resolve, reject) => {
      const tx = db.transaction(['versions', 'snapshots'], 'readwrite')
      const versions = tx.objectStore('versions')
      const existing = versions.index('owner').getAll(owner)
      let latest: ProjectVersion
      tx.onabort = () => reject(tx.error ?? new Error('Import aborted'))
      tx.oncomplete = () => resolve(latest)
      existing.onsuccess = () => {
        const name = availableName(backup.name, new Set(existing.result.map(row => row.name)), suffix)
        try {
          for (const { version, savedAt, snapshot } of backup.versions) {
            const key = [owner, name, version]
            latest = { name, version, savedAt }
            versions.add({ ...latest, owner }, key)
            tx.objectStore('snapshots').add(snapshot, key)
          }
        } catch {
          tx.abort()
        }
      }
    })
  } finally {
    db.close()
  }
}

// Keep the small version index separate so opening the picker never reads all PNGs.
async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('semantic-sand-comparison-projects', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('versions').createIndex('owner', 'owner')
      db.createObjectStore('snapshots')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function readStore<T>(store: string, query: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = query(db.transaction(store).objectStore(store))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

export async function listVersions(owner: string): Promise<ProjectVersion[]> {
  const rows = await readStore<(ProjectVersion & { owner: string })[]>('versions', store => store.index('owner').getAll(owner))
  return rows.sort((a, b) => b.savedAt - a.savedAt || b.version - a.version)
}

export async function loadVersion(owner: string, version: ProjectVersion): Promise<ProjectSnapshot> {
  const snapshot = await readStore<ProjectSnapshot>('snapshots', store => store.get([owner, version.name, version.version]))
  if (!snapshot?.brief?.text || !snapshot.previews?.length || !Array.isArray(snapshot.selected)) {
    throw new Error('Invalid project version')
  }
  return snapshot
}

export async function saveVersion(owner: string, name: string, snapshot: ProjectSnapshot): Promise<ProjectVersion> {
  if (!owner || !name.trim() || !snapshot.previews.length) throw new Error('Empty project')
  const db = await database()
  try {
    return await new Promise<ProjectVersion>((resolve, reject) => {
      const tx = db.transaction(['versions', 'snapshots'], 'readwrite')
      const versions = tx.objectStore('versions')
      const latest = versions.openCursor(IDBKeyRange.bound([owner, name, 0], [owner, name, Number.MAX_SAFE_INTEGER]), 'prev')
      let saved: ProjectVersion
      tx.onabort = () => reject(tx.error ?? new Error('Save aborted'))
      tx.oncomplete = () => resolve(saved)
      latest.onsuccess = () => {
        const version = (latest.result?.value.version ?? 0) + 1
        saved = { name, version, savedAt: Date.now() }
        const key = [owner, name, version]
        try {
          versions.add({ ...saved, owner }, key)
          tx.objectStore('snapshots').add(snapshot, key)
        } catch {
          tx.abort()
        }
      }
    })
  } finally {
    db.close()
  }
}
