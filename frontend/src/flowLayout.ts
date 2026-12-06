import type { FlowSpec } from './flowSpec'

export interface Point { x: number; y: number }
export interface Box { x: number; y: number; width: number; height: number }
export interface PlacedNode extends Box { id: string; rank: number }
export interface PlacedEdge { index: number; points: Point[]; label?: Box; backward: boolean }

export function textWidth(text: string, size: number) {
  return Array.from(text).reduce((width, char) => width + (/[^\x00-\xff]/.test(char) ? size : size * 0.62), 0)
}

function overlaps(a: Box, b: Box, gap = 0) {
  return Math.abs(a.x - b.x) * 2 < a.width + b.width + gap * 2 &&
    Math.abs(a.y - b.y) * 2 < a.height + b.height + gap * 2
}

function throughBox(a: Point, b: Point, box: Box, gap = 0) {
  const left = box.x - box.width / 2 - gap, right = box.x + box.width / 2 + gap
  const top = box.y - box.height / 2 - gap, bottom = box.y + box.height / 2 + gap
  if (a.x === b.x) return a.x > left && a.x < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom
  return a.y > top && a.y < bottom && Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right
}

function simplify(points: Point[]) {
  const result: Point[] = []
  for (const point of points) {
    const last = result[result.length - 1], previous = result[result.length - 2]
    if (last?.x === point.x && last.y === point.y) continue
    if (previous && ((previous.x === last.x && last.x === point.x) || (previous.y === last.y && last.y === point.y))) result.pop()
    result.push(point)
  }
  return result
}

// Deterministic feedback edges make cycles finite without changing the stored graph.
function layers(flow: FlowSpec) {
  const sorted = [...flow.nodes].sort((a, b) => a.id.localeCompare(b.id))
  const outgoing = new Map(sorted.map(node => [node.id, [] as string[]]))
  for (const edge of flow.edges) outgoing.get(edge.from)?.push(edge.to)
  for (const targets of outgoing.values()) targets.sort()
  const active = new Set<string>(), visited = new Set<string>(), order: string[] = []
  const feedback = new Set<string>()
  function visit(id: string) {
    if (visited.has(id)) return
    visited.add(id); active.add(id)
    for (const target of outgoing.get(id) ?? []) {
      if (active.has(target)) feedback.add(JSON.stringify([id, target]))
      else visit(target)
    }
    active.delete(id); order.push(id)
  }
  for (const node of [...sorted.filter(node => node.type === 'start'), ...sorted]) visit(node.id)
  const ranks = new Map(sorted.map(node => [node.id, 0]))
  for (const id of order.reverse()) {
    for (const target of outgoing.get(id) ?? []) {
      if (!feedback.has(JSON.stringify([id, target]))) ranks.set(target, Math.max(ranks.get(target) ?? 0, (ranks.get(id) ?? 0) + 1))
    }
  }
  const rows: string[][] = []
  for (const node of sorted) (rows[ranks.get(node.id)!] ??= []).push(node.id)
  // Barycentric sweeps reduce crossings between neighbouring layers.
  const forward = flow.edges.filter(edge => (ranks.get(edge.from) ?? 0) < (ranks.get(edge.to) ?? 0))
  for (let sweep = 0; sweep < 6; sweep++) {
    const positions = new Map(rows.flatMap(row => row.map((id, index) => [id, index] as const)))
    const indices = rows.map((_, index) => index)
    if (sweep % 2) indices.reverse()
    for (const index of indices) {
      const score = (id: string) => {
        const neighbours = forward.filter(edge => sweep % 2 ? edge.from === id : edge.to === id)
          .map(edge => positions.get(sweep % 2 ? edge.to : edge.from)!)
        return neighbours.length ? neighbours.reduce((sum, value) => sum + value, 0) / neighbours.length : positions.get(id)!
      }
      rows[index].sort((a, b) => score(a) - score(b) || a.localeCompare(b))
      rows[index].forEach((id, position) => positions.set(id, position))
    }
  }
  return rows
}

interface SearchEntry { key: number; distance: number; estimate: number }
class Queue {
  private items: SearchEntry[] = []
  push(entry: SearchEntry) {
    this.items.push(entry)
    let index = this.items.length - 1
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (this.items[parent].estimate <= entry.estimate) break
      this.items[index] = this.items[parent]; index = parent
    }
    this.items[index] = entry
  }
  pop() {
    const first = this.items[0], last = this.items.pop()
    if (!this.items.length || !last) return first
    let index = 0
    while (index * 2 + 1 < this.items.length) {
      let child = index * 2 + 1
      if (child + 1 < this.items.length && this.items[child + 1].estimate < this.items[child].estimate) child++
      if (this.items[child].estimate >= last.estimate) break
      this.items[index] = this.items[child]; index = child
    }
    this.items[index] = last
    return first
  }
}

function crossingCost(a: Point, b: Point, routes: Point[][]) {
  let cost = 0
  for (const route of routes) for (let i = 1; i < route.length; i++) {
    const c = route[i - 1], d = route[i]
    if (a.x === b.x && c.y === d.y && a.x > Math.min(c.x, d.x) && a.x < Math.max(c.x, d.x) && c.y > Math.min(a.y, b.y) && c.y < Math.max(a.y, b.y)) cost += 160
    if (a.y === b.y && c.x === d.x && a.y > Math.min(c.y, d.y) && a.y < Math.max(c.y, d.y) && c.x > Math.min(a.x, b.x) && c.x < Math.max(a.x, b.x)) cost += 160
    if (a.x === b.x && c.x === d.x && a.x === c.x) cost += Math.max(0, Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y))) * 5
    if (a.y === b.y && c.y === d.y && a.y === c.y) cost += Math.max(0, Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x))) * 5
  }
  return cost
}

function routeBetween(start: Point, end: Point, boxes: Box[], routes: Point[][], extraX: number[]) {
  const xs = [...new Set([start.x, end.x, ...extraX, ...boxes.flatMap(box => [box.x, box.x - box.width / 2 - 16, box.x + box.width / 2 + 16])])].sort((a, b) => a - b)
  const ys = [...new Set([start.y, end.y, ...boxes.flatMap(box => [box.y, box.y - box.height / 2 - 16, box.y + box.height / 2 + 16])])].sort((a, b) => a - b)
  const pointAt = (key: number): Point => ({ x: xs[Math.floor(key / ys.length)], y: ys[key % ys.length] })
  const id = (point: Point) => xs.indexOf(point.x) * ys.length + ys.indexOf(point.y)
  const startId = id(start), endId = id(end)
  const distances = new Map<number, number>([[startId * 3, 0]])
  const previous = new Map<number, number>()
  const queue = new Queue()
  queue.push({ key: startId * 3, distance: 0, estimate: 0 })
  let entry: SearchEntry | undefined
  while ((entry = queue.pop())) {
    if (entry.distance !== distances.get(entry.key)) continue
    const location = Math.floor(entry.key / 3), direction = entry.key % 3
    if (location === endId) {
      const points: Point[] = []
      let key: number | undefined = entry.key
      while (key !== undefined) { points.push(pointAt(Math.floor(key / 3))); key = previous.get(key) }
      return simplify(points.reverse())
    }
    const xi = Math.floor(location / ys.length), yi = location % ys.length
    const a = pointAt(location)
    for (const [x, y, nextDirection] of [[xi - 1, yi, 1], [xi + 1, yi, 1], [xi, yi - 1, 2], [xi, yi + 1, 2]]) {
      if (x < 0 || x >= xs.length || y < 0 || y >= ys.length) continue
      const next = x * ys.length + y, b = pointAt(next)
      if (boxes.some(box => throughBox(a, b, box, 8))) continue
      const distance = entry.distance + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) +
        (direction && direction !== nextDirection ? 24 : 0) + crossingCost(a, b, routes)
      const key = next * 3 + nextDirection
      if (distance >= (distances.get(key) ?? Infinity)) continue
      distances.set(key, distance); previous.set(key, entry.key)
      queue.push({ key, distance, estimate: distance + Math.abs(b.x - end.x) + Math.abs(b.y - end.y) })
    }
  }
  // Ports and perimeter lanes lie outside expanded boxes, so this is only
  // reachable for malformed/incomplete drafts. Never draw through a node.
  return null
}

export function layoutFlow(flow: FlowSpec, fontSize: number) {
  const byId = new Map(flow.nodes.map(node => [node.id, node]))
  const nodes: PlacedNode[] = []
  let y = 72
  for (const [rank, row] of layers(flow).entries()) {
    const sizes = row.map(id => ({ id, width: Math.max(112, textWidth(byId.get(id)!.label, fontSize) + 48), height: byId.get(id)!.type === 'decision' ? 72 : 48 }))
    const height = Math.max(...sizes.map(size => size.height))
    let x = -(sizes.reduce((sum, size) => sum + size.width, 0) + (sizes.length - 1) * 64) / 2
    for (const size of sizes) {
      nodes.push({ ...size, x: x + size.width / 2, y: y + height / 2, rank })
      x += size.width + 64
    }
    y += height + 64
  }
  const placed = new Map(nodes.map(node => [node.id, node]))
  const left = Math.min(0, ...nodes.map(node => node.x - node.width / 2))
  const right = Math.max(0, ...nodes.map(node => node.x + node.width / 2))
  const edges: PlacedEdge[] = [], routes: Point[][] = []
  let loop = 0
  for (const [index, edge] of flow.edges.entries()) {
    const source = placed.get(edge.from), target = placed.get(edge.to)
    if (!source || !target) continue
    const backward = source.rank >= target.rank
    const branch = byId.get(source.id)?.type === 'decision' && flow.edges.filter(item => item.from === source.id).length > 1
    const side = target.x < source.x ? -1 : 1
    const start = backward ? { x: source.x - source.width / 2, y: source.y } :
      branch && source.x !== target.x ? { x: source.x + side * source.width / 2, y: source.y } : { x: source.x, y: source.y + source.height / 2 }
    const sideEntry = backward && source.id !== target.id
    const end = sideEntry ? { x: target.x - target.width / 2, y: target.y } : { x: target.x, y: target.y - target.height / 2 }
    const startLead = backward ? { x: start.x - 16, y: start.y } : branch && source.x !== target.x ? { x: start.x + side * 16, y: start.y } : { x: start.x, y: start.y + 16 }
    const endLead = sideEntry ? { x: end.x - 16, y: end.y } : { x: end.x, y: end.y - 16 }
    const lanes = [left - 48 - loop * 28, right + 48 + loop * 28]
    let core: Point[] | null
    if (backward) {
      loop++
      const waypoint = { x: lanes[0], y: startLead.y }
      const first = routeBetween(startLead, waypoint, nodes, routes, lanes)
      const second = routeBetween(waypoint, endLead, nodes, routes, lanes)
      core = first && second ? [...first, ...second] : null
    } else core = routeBetween(startLead, endLead, nodes, routes, lanes)
    if (!core) continue
    const points = simplify([start, ...core, end])
    routes.push(points); edges.push({ index, points, backward })
  }
  const labels: Box[] = []
  for (const edge of edges) {
    const label = flow.edges[edge.index].label
    if (!label) continue
    const width = textWidth(label, fontSize) + 12, height = fontSize + 10
    const candidates: Box[] = []
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1], b = edge.points[i]
      if (a.x === b.x) {
        for (const direction of [1, -1]) candidates.push({ x: a.x + direction * (width / 2 + 7), y: (a.y + b.y) / 2, width, height })
      } else {
        for (const direction of [-1, 1]) candidates.push({ x: (a.x + b.x) / 2, y: a.y + direction * (height / 2 + 7), width, height })
      }
    }
    const score = (box: Box) => nodes.filter(node => overlaps(box, node, 4)).length * 10000 +
      labels.filter(other => overlaps(box, other, 4)).length * 10000 +
      routes.reduce((sum, points) => sum + points.slice(1).filter((point, i) => throughBox(points[i], point, box, 3)).length, 0) * 1000
    candidates.sort((a, b) => score(a) - score(b))
    edge.label = candidates[0]
    if (edge.label) labels.push(edge.label)
  }
  const boxes: Box[] = [...nodes, ...labels, ...edges.flatMap(edge => edge.points.map(point => ({ ...point, width: 0, height: 0 })))]
  const titleHalf = textWidth(flow.title, fontSize + 4) / 2
  const xmin = Math.min(-titleHalf, ...boxes.map(box => box.x - box.width / 2)) - 32
  const xmax = Math.max(titleHalf, ...boxes.map(box => box.x + box.width / 2)) + 32
  const ymin = Math.min(0, ...boxes.map(box => box.y - box.height / 2))
  const ymax = Math.max(80, ...boxes.map(box => box.y + box.height / 2)) + 32
  return { nodes, edges, bounds: { xmin, ymin, width: xmax - xmin, height: ymax - ymin } }
}
