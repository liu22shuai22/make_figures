export type BusinessModel = Record<'roles' | 'objects' | 'steps' | 'branches', string[]>
export type SharedBrief = { text: string; business: BusinessModel }

// Only the current brief is kept in the mounted, account-scoped comparison panel.
export async function resolveBrief(text: string, previous: SharedBrief | undefined, signal: AbortSignal,
  extract: () => Promise<BusinessModel>): Promise<SharedBrief> {
  signal.throwIfAborted()
  if (previous?.text === text) return previous
  const business = await extract()
  signal.throwIfAborted()
  return { text, business }
}
