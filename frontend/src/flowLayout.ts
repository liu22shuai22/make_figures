import type { FlowSpec } from './flowSpec'

export interface Point { x: number; y: number }
export interface Box { x: number; y: number; width: number; height: number }
export interface PlacedNode extends Box { id: string; rank: number; shape: 'box' | 'diamond'; lines?: string[] }
export interface PlacedEdge { index: number; points: Point[]; label?: Box; lines?: string[]; backward: boolean }
export interface FlowLayout {
  nodes: PlacedNode[]
  edges: PlacedEdge[]
  bounds: { xmin: number; ymin: number; width: number; height: number }
}
type LoopStrategy = 'left' | 'right' | 'balanced'
interface PortPolicy {
  legacy: boolean
  reverseDepth: boolean
  returnsFirst: boolean
  bottomBranches: boolean
  outsideMerges?: boolean
}
const DEFAULT_PORT_POLICY: PortPolicy = { legacy: true, reverseDepth: false, returnsFirst: true, bottomBranches: false }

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
function layers(flow: FlowSpec, numeric: boolean) {
  const sorted = [...flow.nodes].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric }))
  const outgoing = new Map(sorted.map(node => [node.id, [] as string[]]))
  for (const edge of flow.edges) outgoing.get(edge.from)?.push(edge.to)
  for (const targets of outgoing.values()) targets.sort((a, b) => a.localeCompare(b, undefined, { numeric }))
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

// A DFS can enter a sibling branch through a return before seeing its fork.
// Compare breadth-first levels only when they preserve the forward direction
// of every non-cyclic edge (a shortcut must not turn a normal step into a return).
function forkLevels(flow: FlowSpec) {
  const outgoing = new Map(flow.nodes.map(n => [n.id, [] as string[]]))
  for (const { from, to } of flow.edges) outgoing.get(from)?.push(to)
  const queue = flow.nodes.filter(n => n.type === 'start').map(n => n.id)
  const depth = new Map(queue.map(id => [id, 0]))
  for (const id of queue) for (const next of outgoing.get(id) ?? []) {
    if (depth.has(next)) continue
    depth.set(next, depth.get(id)! + 1)
    queue.push(next)
  }
  if (depth.size !== flow.nodes.length) return
  for (const { from, to } of flow.edges) {
    if (depth.get(from)! < depth.get(to)!) continue
    if (depth.get(from) === depth.get(to)) return
    const reachable = new Set([to])
    for (const id of reachable) for (const next of outgoing.get(id) ?? []) {
      if (depth.get(next)! > depth.get(id)!) reachable.add(next)
    }
    if (!reachable.has(from)) return
  }
  const rows: string[][] = []
  for (const id of queue) (rows[depth.get(id)!] ??= []).push(id)
  return rows.map(row => row.sort())
}

// Keep several partial orders: a tie at a split may be decisive at the merge.
function branchOrders(flow: FlowSpec, rows: string[][]) {
  const rank = new Map(rows.flatMap((row, i) => row.map(id => [id, i] as const)))
  const returns = flow.edges.filter(e => rank.get(e.from)! > rank.get(e.to)!)
  let beam = [{ plan: [] as string[][], cost: 0 }]
  for (const [i, row] of rows.entries()) {
    const incoming = flow.edges.filter(e => rank.get(e.from) === i - 1 && rank.get(e.to) === i)
    // Enumerate small forks, bound wide ones to adjacent swaps and reflection.
    const choices: string[][] = []
    function permute(prefix: string[], rest: string[]) {
      if (!rest.length) choices.push(prefix)
      else for (const id of rest) permute([...prefix, id], rest.filter(item => item !== id))
    }
    if (row.length <= 4) permute([], row)
    else {
      choices.push(row, [...row].reverse())
      for (let a = 1; a < row.length; a++) {
        const copy = [...row]
        copy.splice(a - 1, 2, row[a], row[a - 1])
        choices.push(copy)
      }
    }
    const next = beam.flatMap(({ plan, cost }) => choices.map(order => {
      let penalty = cost
      const lines = incoming.map(e => [plan[i - 1].indexOf(e.from), order.indexOf(e.to)])
      for (const [j, [a, b]] of lines.entries()) {
        for (let k = 0; k < j; k++) if ((a - lines[k][0]) * (b - lines[k][1]) < 0) penalty += 40
        penalty += Math.abs(a - b + (order.length - plan[i - 1].length) / 2)
      }
      for (const e of returns) if (rank.get(e.from) === i) {
        const target = plan[rank.get(e.to)!]
        const left = order.indexOf(e.from) + target.indexOf(e.to)
        penalty += 12 * Math.min(left, order.length + target.length - 2 - left)
      }
      return { plan: [...plan, order], cost: penalty }
    }))
    beam = next.sort((a, b) => a.cost - b.cost).slice(0, 12)
  }
  return beam.map(item => item.plan)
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
  const xIndex = new Map(xs.map((value, index) => [value, index]))
  const yIndex = new Map(ys.map((value, index) => [value, index]))
  const pointAt = (key: number): Point => ({ x: xs[Math.floor(key / ys.length)], y: ys[key % ys.length] })
  const id = (point: Point) => (xIndex.get(point.x) ?? -1) * ys.length + (yIndex.get(point.y) ?? -1)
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

export type FlowPositions = Record<string, { x: number; y: number }>

function wrapText(text: string, fontSize: number, limit: number) {
  const chars = Array.from(text)
  const total = textWidth(text, fontSize)
  const count = Math.ceil(total / (limit * fontSize))
  if (count <= 1) return [text]
  const lines: string[] = []
  let remaining = total
  let start = 0
  for (let row = 0; row < count - 1; row++) {
    const target = remaining / (count - row)
    let width = 0
    let end = start
    while (end < chars.length) {
      const next = textWidth(chars[end], fontSize)
      if (width + next / 2 > target) break
      width += next
      end++
    }
    lines.push(chars.slice(start, end).join(''))
    remaining -= width
    start = end
  }
  lines.push(chars.slice(start).join(''))
  return lines
}

export function measureNode(node: FlowSpec['nodes'][number], fontSize: number) {
  const lines = wrapText(node.label, fontSize, node.type === 'decision' ? 9 : 12)
  const width = Math.max(...lines.map(line => textWidth(line, fontSize)))
  const height = lines.length * fontSize * 1.25
  // A diamond narrows toward both tips. Reserve room for the outer text rows.
  if (node.type === 'decision') {
    const h = Math.max(72, height * 2 + 24)
    return { lines, width: Math.max(112, (width + 12) / (1 - height / h)), height: h }
  }
  return { lines, width: Math.max(112, width + 48), height: Math.max(48, height + 20) }
}

// Find a continuous business path without relying on numbered node IDs.
// Bound the search for highly connected graphs and leave real forks in layers.
function continuousRows(flow: FlowSpec) {
  const starts = flow.nodes.filter(node => node.type === 'start')
  if (starts.length !== 1 || flow.nodes.length < 3) return
  const outgoing = new Map(flow.nodes.map(node => [node.id, new Set<string>()]))
  const incoming = new Map(flow.nodes.map(node => [node.id, new Set<string>()]))
  for (const edge of flow.edges) {
    if (edge.from === edge.to || !outgoing.has(edge.from) || !incoming.has(edge.to)) return
    outgoing.get(edge.from)!.add(edge.to)
    incoming.get(edge.to)!.add(edge.from)
  }
  const path = new Set<string>()
  let budget = 512
  function visit(id: string): boolean {
    if (--budget < 0) return false
    path.add(id)
    if (path.size === flow.nodes.length) return true
    const next = [...outgoing.get(id)!].filter(target => !path.has(target))
    const availableParents = (target: string) => [...incoming.get(target)!].filter(parent => !path.has(parent)).length
    next.sort((a, b) => availableParents(a) - availableParents(b))
    for (const target of next) if (visit(target)) return true
    path.delete(id)
    return false
  }
  if (visit(starts[0].id)) return [...path].map(id => [id])
}

// A single spine can carry both skipped steps and returns outside the chain.
// Interleaved intervals cross on the same side. Nested intervals share a side
// safely when the shorter span is routed closer to the spine.
function spineRoutes(flow: FlowSpec, nodes: PlacedNode[], placed: Map<string, PlacedNode>, optimize: boolean) {
  const paths = new Map<number, Point[]>()
  const spans = flow.edges.flatMap((edge, index) => {
    const a = placed.get(edge.from), b = placed.get(edge.to)
    if (!a || !b || a === b || b.rank === a.rank + 1) return []
    const [top, bottom] = a.rank < b.rank ? [a, b] : [b, a]
    return [{ index, top, bottom, length: bottom.rank - top.rank, reverse: a === bottom, side: 0, lane: 0 }]
  }).sort((a, b) => b.length - a.length || a.top.rank - b.top.rank || a.index - b.index)
  const left = Math.min(...nodes.map(node => node.x - node.width / 2))
  const right = Math.max(...nodes.map(node => node.x + node.width / 2))
  // Crossing an interval costs more than all possible lane-sharing penalties.
  const weights = spans.map(a => spans.map(b => {
    const overlap = Math.min(a.bottom.rank, b.bottom.rank) - Math.max(a.top.rank, b.top.rank)
    if (a === b || overlap < 0) return 0
    return overlap > 0 && overlap < Math.min(a.length, b.length) ? spans.length ** 2 + 1 : 1
  }))
  const indices = spans.map((_, i) => i)
  const degrees = weights.map(row => row.reduce((sum, value) => sum + value, 0))
  const byDegree = [...indices].sort((a, b) => degrees[b] - degrees[a])
  let bestCost = Infinity
  // Changing the first interval can unlock a different local optimum.
  for (const first of optimize ? [-1, ...byDegree.slice(0, 12)] : [-1]) {
    const order = first < 0 ? indices : [first, ...byDegree.filter(i => i !== first)]
    const sides = spans.map(() => 0)
    for (let pass = 0; pass < 6; pass++) {
      let changed = false
      for (const i of order) {
        const balance = weights[i].reduce((sum, weight, j) => sum + weight * sides[j], 0)
        const side = balance === 0 ? sides[i] || -1 : -Math.sign(balance)
        if (side !== sides[i]) changed = true
        sides[i] = side
      }
      if (!changed) break
    }
    const cost = weights.reduce((sum, row, i) => sum + row.reduce((value, weight, j) =>
      sides[i] === sides[j] ? value + weight : value, 0), 0)
    if (cost < bestCost) {
      bestCost = cost
      spans.forEach((span, i) => { span.side = sides[i] })
    }
    if (!cost) break
  }
  for (const span of spans.reverse()) {
    const neighbours = spans.filter(other => other.side === span.side && other !== span)
    const occupied = neighbours.filter(other => other.lane && other.bottom.rank >= span.top.rank && other.top.rank <= span.bottom.rank)
    const nested = occupied.filter(other => other.top.rank >= span.top.rank && other.bottom.rank <= span.bottom.rank)
    span.lane = 1 + Math.max(0, ...nested.map(other => other.lane))
    while (occupied.some(other => other.lane === span.lane)) span.lane++
    const laneX = (span.side < 0 ? left : right) + span.side * (40 + (span.lane - 1) * 28)
    function endpoint(node: PlacedNode) {
      const incident = [span, ...neighbours.filter(other => other.top === node || other.bottom === node)]
      // Separate upward and downward edges, then order nested edges by span.
      const order = (item: typeof span) => item.top === node ? -item.length : item.length
      incident.sort((a, b) => Number(a.top === node) - Number(b.top === node) || order(a) - order(b) || a.index - b.index)
      const offset = (incident.indexOf(span) - (incident.length - 1) / 2) * Math.min(12, node.height * 0.55 / Math.max(1, incident.length - 1))
      const scale = node.shape === 'diamond' ? 1 - 2 * Math.abs(offset) / node.height : 1
      return { x: node.x + span.side * node.width / 2 * scale, y: node.y + offset }
    }
    const start = endpoint(span.top), end = endpoint(span.bottom)
    const points = [start, { x: laneX, y: start.y }, { x: laneX, y: end.y }, end]
    paths.set(span.index, span.reverse ? points.reverse() : points)
  }
  return paths
}

function buildFlow(
  flow: FlowSpec,
  fontSize: number,
  strategy: LoopStrategy,
  numeric: boolean,
  ports: PortPolicy = DEFAULT_PORT_POLICY,
  aligned = false,
  positions?: FlowPositions,
  rows = layers(flow, numeric),
): FlowLayout {
  const byId = new Map(flow.nodes.map(node => [node.id, node]))
  const nodes: PlacedNode[] = []
  const sizesById = new Map(flow.nodes.map(node => [node.id, measureNode(node, fontSize)]))
  const pitch = Math.max(112, ...rows.filter(row => row.length > 1).flatMap(row =>
    row.map(id => sizesById.get(id)!.width))) + 64
  let y = 72
  for (const [rank, row] of rows.entries()) {
    const sizes = row.map(id => ({ id, ...sizesById.get(id)! }))
    const height = Math.max(...sizes.map(size => size.height))
    let x = -(sizes.reduce((sum, size) => sum + size.width, 0) + (sizes.length - 1) * 64) / 2
    for (const size of sizes) {
      const center = aligned ? (row.indexOf(size.id) - (row.length - 1) / 2) * pitch : x + size.width / 2
      nodes.push({ ...size, x: center, y: y + height / 2, rank, shape: byId.get(size.id)!.type === 'decision' ? 'diamond' : 'box' })
      x += size.width + 64
    }
    y += height + 64
  }
  const placed = new Map(nodes.map(node => [node.id, node]))
  const hasFixed = Boolean(positions && Object.keys(positions).length)
  if (hasFixed) {
    for (const node of nodes) {
      const fixed = positions![node.id]
      if (!fixed) continue
      if (Number.isFinite(fixed.x)) node.x = fixed.x
      if (Number.isFinite(fixed.y)) node.y = fixed.y
    }
  }
  function forwardIns(id: string) {
    const rank = placed.get(id)?.rank ?? 0
    return flow.edges.filter(item => item.to === id && (placed.get(item.from)?.rank ?? Infinity) < rank)
  }
  function forwardOuts(id: string) {
    const rank = placed.get(id)?.rank ?? 0
    return flow.edges.filter(item => item.from === id && (placed.get(item.to)?.rank ?? -1) > rank)
  }
  // Move parallel continuations as a group. Moving one child at a time can
  // otherwise be blocked by a sibling which is about to vacate its column.
  if (!hasFixed) for (const row of rows) {
    const current = row.map(id => placed.get(id)!)
    const preferred = current.map(node => {
      const parents = forwardIns(node.id).map(item => placed.get(item.from)!)
      if (parents.length === 1) return parents[0].x
      if (aligned && row.length === 1 && parents.length >= 3 && parents.length % 2 === 1) {
        return parents.map(p => p.x).sort((a, b) => a - b)[Math.floor(parents.length / 2)]
      }
      return node.x
    })
    const clear = (i: number, j: number, x: number) =>
      Math.abs(preferred[i] - x) >= (current[i].width + current[j].width) / 2 + 24
    const together = aligned && current.every((_, i) =>
      current.every((_, j) => j >= i || clear(i, j, preferred[j])))
    current.forEach((node, i) => {
      if (together || current.every((other, j) => i === j || clear(i, j, other.x))) node.x = preferred[i]
    })
  }
  const left = Math.min(0, ...nodes.map(node => node.x - node.width / 2))
  const right = Math.max(0, ...nodes.map(node => node.x + node.width / 2))
  const edges: PlacedEdge[] = [], routes: Point[][] = []
  const loopLanes: Array<Array<Array<[number, number]>>> = [[], []]
  // Reserve short forward paths before routing returns around them.
  const ordered = Array.from(flow.edges.entries())
  const spine = aligned && rows.every(row => row.length === 1) &&
    nodes.every((node, i) => !i || node.y - nodes[i - 1].y >= (node.height + nodes[i - 1].height) / 2 + 32) &&
    !flow.edges.some(edge => edge.from === edge.to) &&
    new Set(flow.edges.map(edge => JSON.stringify([edge.from, edge.to]))).size === flow.edges.length
    ? spineRoutes(flow, nodes, placed, strategy === 'balanced') : null
  const depth = (edge: FlowSpec['edges'][number]) => (placed.get(edge.to)?.rank ?? 0) - (placed.get(edge.from)?.rank ?? 0)
  // Place nested returns before longer bypasses so the outer route clears both.
  if (aligned) ordered.sort(([, a], [, b]) => {
    const priority = ports.outsideMerges ? 0 : Number(depth(a) <= 0) - Number(depth(b) <= 0)
    return priority || Math.abs(depth(a)) - Math.abs(depth(b))
  })
  const bypasses = new Set(ports.outsideMerges ? flow.edges.filter(edge =>
    depth(edge) > 1 && forwardIns(edge.to).length > 1 &&
    (forwardOuts(edge.from).length === 1 || placed.get(edge.from)?.shape === 'diamond')) : [])
  for (const [index, edge] of ordered) {
    const source = placed.get(edge.from), target = placed.get(edge.to)
    if (!source || !target) continue
    const backward = source.rank >= target.rank
    if (spine) {
      const points = spine.get(index) ?? [
        { x: source.x, y: source.y + source.height / 2 },
        { x: target.x, y: target.y - target.height / 2 },
      ]
      if (points.length === 2 && source.x !== target.x) {
        const y = (points[0].y + points[1].y) / 2
        points.splice(1, 0, { x: source.x, y }, { x: target.x, y })
      }
      routes.push(points)
      edges.push({ index, points, backward })
      continue
    }
    const side = target.x < source.x ? -1 : target.x > source.x ? 1 : (strategy === 'right' ? 1 : -1)
    const startNode = source
    const endNode = target
    const outside = bypasses.has(edge)
    // Fan-out to the next layer leaves from the sides; a lone next-layer continuation
    // stays bottom, and later/alternate targets leave sideways (even if all x match).
    function isSideBranch(from: PlacedNode, to: PlacedNode) {
      if (from.shape !== 'diamond' || ports.bottomBranches) return false
      const outs = forwardOuts(from.id)
      if (outs.length <= 1) return false
      const minRank = Math.min(...outs.map(item => placed.get(item.to)?.rank ?? Infinity))
      const atMin = outs.filter(item => (placed.get(item.to)?.rank ?? Infinity) === minRank)
      if (atMin.length > 1) {
        // Keep a same-column next-layer branch on the bottom face so the main chain can drop straight.
        return !(to.rank === minRank && from.x === to.x)
      }
      return to.rank !== minRank
    }
    function usesFace(from: PlacedNode, to: PlacedNode, outgoing: boolean, direction: 'top' | 'bottom' | 'left' | 'right') {
      if (from.rank >= to.rank) {
        if (!outgoing && from.id === to.id) return direction === 'top'
        // Balanced returns try both banks; count the edge on either side face.
        if (strategy === 'balanced') return direction === 'left' || direction === 'right'
        return direction === (strategy === 'right' ? 'right' : 'left')
      }
      if (!outgoing) return direction === 'top'
      if (isSideBranch(from, to)) {
        if (from.x !== to.x) return direction === (from.x > to.x ? 'left' : 'right')
        return direction === (strategy === 'right' ? 'right' : 'left')
      }
      return direction === 'bottom'
    }
    function port(node: PlacedNode, direction: 'top' | 'bottom' | 'left' | 'right', outgoing: boolean) {
      const vertical = direction === 'top' || direction === 'bottom'
      const incidents = flow.edges.flatMap((item, itemIndex) => [
        ...(item.from === node.id ? [{ key: itemIndex * 2, outgoing: true, other: placed.get(item.to) }] : []),
        ...(item.to === node.id ? [{ key: itemIndex * 2 + 1, outgoing: false, other: placed.get(item.from) }] : []),
      ]).filter(item => {
        if (!item.other) return false
        if (bypasses.has(flow.edges[Math.floor(item.key / 2)])) return !vertical
        const from = item.outgoing ? node : item.other, to = item.outgoing ? item.other : node
        return usesFace(from, to, item.outgoing, direction)
      }).sort((a, b) => {
        const horizontalOrder = (a.other?.x ?? 0) - (b.other?.x ?? 0)
        const depthOrder = (a.other?.y ?? 0) - (b.other?.y ?? 0)
        const approachSide = Math.sign(((a.other?.x ?? node.x) + (b.other?.x ?? node.x)) / 2 - node.x) || 1
        if (ports.legacy) return depthOrder || horizontalOrder || a.key - b.key
        return vertical
          ? horizontalOrder || depthOrder * approachSide * (ports.reverseDepth ? -1 : 1) || a.key - b.key
          : (Number(a.outgoing) - Number(b.outgoing)) * (ports.returnsFirst ? 1 : -1) || depthOrder || a.key - b.key
      })
      const slot = Math.max(0, incidents.findIndex(item => item.key === index * 2 + (outgoing ? 0 : 1)))
      const span = vertical ? Math.max(16, node.width - node.height) : node.height * 0.6
      // Opposing diagonals would otherwise share a vertical segment between rows.
      const half = span / 2 * (!ports.legacy && aligned && direction === 'bottom' ? 0.65 : 1)
      // Prefer the other endpoint's x; side-routed inbound edges keep the outer slots so the
      // main-column parent can keep a centered straight drop into a merge node.
      const ideals = incidents.map((item, itemSlot) => {
        const other = item.other
        const fallback = node.x + (itemSlot - (incidents.length - 1) / 2) *
          Math.min(12, Math.max(16, span) / Math.max(1, incidents.length - 1))
        if (!vertical || !other) return Math.max(node.x - half, Math.min(node.x + half, fallback))
        const from = item.outgoing ? node : other
        const to = item.outgoing ? other : node
        if (!item.outgoing && isSideBranch(from, to)) {
          if (incidents.length === 1 && from.x !== to.x) return node.x
          const approach = Math.sign(other.x - node.x) || (strategy === 'right' ? 1 : -1)
          return Math.max(node.x - half, Math.min(node.x + half, node.x + approach * Math.max(12, half * 0.75)))
        }
        return Math.max(node.x - half, Math.min(node.x + half, other.x))
      })
      for (let pass = 0; pass < incidents.length; pass++) {
        let moved = false
        for (let i = 1; i < ideals.length; i++) {
          const minGap = Math.min(12, half)
          if (ideals[i] - ideals[i - 1] >= minGap) continue
          const mid = (ideals[i - 1] + ideals[i]) / 2
          ideals[i - 1] = Math.max(node.x - half, mid - minGap / 2)
          ideals[i] = Math.min(node.x + half, mid + minGap / 2)
          moved = true
        }
        if (!moved) break
      }
      let offset = (ideals[slot] ?? node.x) - node.x
      // Only pin centered ports for a lone bottom→top continuation (never collapse merge slots).
      if (vertical && !backward && !isSideBranch(startNode, endNode) && startNode.x === endNode.x &&
        incidents.length <= 1) offset = 0
      const sign = direction === 'top' || direction === 'left' ? -1 : 1
      if (vertical) {
        const depth = node.shape === 'diamond' ? node.height / 2 * (1 - Math.abs(offset) / (node.width / 2)) : node.height / 2
        return { point: { x: node.x + offset, y: node.y + sign * depth }, lead: { x: node.x + offset, y: node.y + sign * (node.height / 2 + 16) } }
      }
      const depth = node.shape === 'diamond' ? node.width / 2 * (1 - Math.abs(offset) / (node.height / 2)) : node.width / 2
      return { point: { x: node.x + sign * depth, y: node.y + offset }, lead: { x: node.x + sign * (node.width / 2 + 16), y: node.y + offset } }
    }
    function candidate(loopSide: number) {
      const sourceDirection = backward || outside ? (loopSide < 0 ? 'left' : 'right') :
        isSideBranch(startNode, endNode) ? (side < 0 ? 'left' : 'right') : 'bottom'
      const targetDirection = (backward || outside) && startNode.id !== endNode.id ? (loopSide < 0 ? 'left' : 'right') : 'top'
      const sourcePort = port(startNode, sourceDirection, true), targetPort = port(endNode, targetDirection, false)
      let start = sourcePort.point, end = targetPort.point
      let startLead = sourcePort.lead, endLead = targetPort.lead
      // Single-parent drops: if the faces overlap in x, share one abscissa (no merge-port fight).
      if (!backward && sourceDirection === 'bottom' && forwardIns(endNode.id).length === 1 && forwardOuts(startNode.id).length === 1) {
        const sourceHalf = startNode.shape === 'diamond' ? 0 : Math.max(0, (startNode.width - startNode.height) / 2)
        const targetHalf = endNode.shape === 'diamond' ? 0 : Math.max(0, (endNode.width - endNode.height) / 2)
        const lo = Math.max(startNode.x - sourceHalf, endNode.x - targetHalf)
        const hi = Math.min(startNode.x + sourceHalf, endNode.x + targetHalf)
        if (lo <= hi) {
          const shared = Math.max(lo, Math.min(hi, startNode.x))
          start = { ...start, x: shared }
          end = { ...end, x: shared }
          startLead = { ...startLead, x: shared }
          endLead = { ...endLead, x: shared }
        }
      }
      const bank = loopSide < 0 ? 0 : 1
      const interval: [number, number] = backward ? [endNode.rank, startNode.rank] : [startNode.rank, endNode.rank]
      let lane = loopLanes[bank].findIndex(used => used.every(([top, bottom]) => interval[1] < top || interval[0] > bottom))
      if (lane < 0) lane = loopLanes[bank].length
      const lanes = [left - 48 - lane * 28, right + 48 + lane * 28]
      const segmentClear = (points: Point[]) => points.slice(1).every((point, i) =>
        !nodes.some(node => passesThroughNode(points[i], point, node)) && !crossingCost(points[i], point, routes))
      let core: Point[] | null
      if (backward || outside) {
        // A local return only needs to clear the rows it actually spans.
        const span = nodes.filter(node => node.rank >= interval[0] && node.rank <= interval[1])
        if (aligned && (!hasFixed || ports.outsideMerges)) {
          const outer = Math.max(...span.map(node => loopSide * node.x + node.width / 2))
          lanes[bank] = loopSide * (outer + 40 + lane * 28)
        }
        const waypoint = { x: lanes[bank], y: startLead.y }
        const direct = [start, waypoint, { x: waypoint.x, y: end.y }, end]
        if (startNode.id !== endNode.id && start.y !== end.y && segmentClear(direct)) {
          core = direct.slice(1, -1)
        } else {
          const first = routeBetween(startLead, waypoint, nodes, routes, lanes)
          const second = routeBetween(waypoint, endLead, nodes, routes, lanes)
          core = first && second ? [...first, ...second] : null
        }
      } else if (start.x === end.x && end.y > start.y && segmentClear([start, end])) {
        // Collinear ports on the main chain: draw one vertical segment, no approach jog.
        core = []
      } else {
        // Try the direct elbow before reserving fixed-length approach segments.
        const elbow = { x: end.x, y: start.y }
        const direct = simplify([start, elbow, end])
        const pointsOut = sourceDirection === 'bottom' ? start.x === end.x :
          (sourceDirection === 'left' ? end.x < start.x : end.x > start.x)
        const clear = pointsOut && end.y > start.y && segmentClear(direct)
        core = clear ? direct.slice(1, -1) : null
        if (!clear && aligned && !ports.legacy && sourceDirection === 'bottom' &&
            endLead.y > startLead.y && start.x !== end.x) {
          // Try independent horizontal tracks in the gap before using the obstacle grid.
          for (const fraction of [0.5, 0, 1, 0.25, 0.75]) {
            const y = startLead.y + fraction * (endLead.y - startLead.y)
            const track = [{ x: start.x, y }, { x: end.x, y }]
            if (segmentClear([start, ...track, end])) { core = track; break }
          }
        }
        core ??= routeBetween(startLead, endLead, nodes, routes, lanes)
      }
      if (!core) return null
      const points = simplify([start, ...core, end])
      let cost = points.length * 8
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i]
        cost += crossingCost(a, b, routes) + (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) * 0.1
      }
      return { points, cost, bank, lane, interval }
    }
    const directions = (backward || outside) && strategy === 'balanced' ? [-1, 1] : [strategy === 'right' ? 1 : -1]
    const options = directions.map(candidate).filter(item => item !== null)
    options.sort((a, b) => a.cost - b.cost)
    const selected = options[0]
    if (!selected) continue
    if (backward || outside) (loopLanes[selected.bank][selected.lane] ??= []).push(selected.interval)
    const points = selected.points
    routes.push(points); edges.push({ index, points, backward })
  }
  edges.sort((a, b) => a.index - b.index)
  const labels: Box[] = []
  const occupied = routes.flatMap(path => path.slice(1).map((b, i) => ({ a: path[i], b })))
  // Short routes have fewer places for a caption. Reserve those first.
  const lengths = new Map(edges.map(edge => [edge, edge.points.slice(1).reduce((sum, p, i) =>
    sum + Math.abs(p.x - edge.points[i].x) + Math.abs(p.y - edge.points[i].y), 0)]))
  for (const edge of [...edges].sort((a, b) => lengths.get(a)! - lengths.get(b)!)) {
    const label = flow.edges[edge.index].label
    if (!label) continue
    edge.lines = wrapText(label, fontSize, 8)
    const width = Math.max(...edge.lines.map(line => textWidth(line, fontSize))) + 12
    const height = fontSize + 10 + (edge.lines.length - 1) * fontSize * 1.25
    const segments = edge.points.slice(1).map((b, i) => ({ a: edge.points[i], b, length: Math.abs(b.x - edge.points[i].x) + Math.abs(b.y - edge.points[i].y) }))
      .sort((a, b) => b.length - a.length)
    let bestScore = Infinity
    search: for (const offset of [7, 19, 31, 47, 63, 95, 127, 191, 255, 319, 383]) for (const { a, b } of segments) {
      for (const fraction of [0.5, 0.25, 0.75, 0.1, 0.9, 0.05, 0.15, 0.2, 0.3, 0.35, 0.4, 0.45, 0.55, 0.6, 0.65, 0.7, 0.8, 0.85, 0.95]) {
        const vertical = a.x === b.x
        for (const direction of vertical ? [1, -1] : [-1, 1]) {
          const box = {
            x: a.x + (b.x - a.x) * fraction + (vertical ? direction * (width / 2 + offset) : 0),
            y: a.y + (b.y - a.y) * fraction + (vertical ? 0 : direction * (height / 2 + offset)),
            width, height,
          }
          let value = 0
          for (const node of nodes) if (overlaps(box, node, 4)) value += 10
          for (const other of labels) if (overlaps(box, other, 4)) value += 10
          for (const line of occupied) {
            if (value >= bestScore) break
            if (throughBox(line.a, line.b, box, 3)) value++
          }
          if (value < bestScore) { edge.label = box; bestScore = value }
          if (!value) break search
        }
      }
    }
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

export function passesThroughNode(a: Point, b: Point, node: Box & { shape?: string }) {
  if (node.shape !== 'diamond') return throughBox(a, b, node)
  const vertical = a.x === b.x
  const distance = vertical ? Math.abs(a.x - node.x) : Math.abs(a.y - node.y)
  const radius = vertical ? node.width / 2 : node.height / 2
  if (distance >= radius) return false
  const span = (vertical ? node.height : node.width) / 2 * (1 - distance / radius)
  const first = vertical ? a.y : a.x, second = vertical ? b.y : b.x
  const center = vertical ? node.y : node.x
  return Math.max(first, second) > center - span + 0.001 && Math.min(first, second) < center + span - 0.001
}

/** Count visible conflicts. Endpoint-only contacts are excluded. */
export function flowLayoutQuality(layout: FlowLayout) {
  let crossings = 0, overlaps = 0, labelConflicts = 0, nodePenetrations = 0
  for (let a = 0; a < layout.edges.length; a++) {
    const first = layout.edges[a]
    for (let i = 1; i < first.points.length; i++) {
      const p = first.points[i - 1], q = first.points[i]
      nodePenetrations += layout.nodes.filter(node => passesThroughNode(p, q, node)).length
      for (let b = a + 1; b < layout.edges.length; b++) {
        const second = layout.edges[b]
        for (let j = 1; j < second.points.length; j++) {
          const r = second.points[j - 1], t = second.points[j]
          const horizontal = p.y === q.y, otherHorizontal = r.y === t.y
          if (horizontal !== otherHorizontal) {
            const h1 = horizontal ? p : r, h2 = horizontal ? q : t
            const v1 = horizontal ? r : p, v2 = horizontal ? t : q
            if (v1.x > Math.min(h1.x, h2.x) && v1.x < Math.max(h1.x, h2.x) &&
              h1.y > Math.min(v1.y, v2.y) && h1.y < Math.max(v1.y, v2.y)) crossings++
          } else if (horizontal && p.y === r.y &&
            Math.min(Math.max(p.x, q.x), Math.max(r.x, t.x)) > Math.max(Math.min(p.x, q.x), Math.min(r.x, t.x))) overlaps++
          else if (!horizontal && p.x === r.x &&
            Math.min(Math.max(p.y, q.y), Math.max(r.y, t.y)) > Math.max(Math.min(p.y, q.y), Math.min(r.y, t.y))) overlaps++
        }
      }
    }
    if (first.label) {
      const label = first.label
      labelConflicts += layout.nodes.filter(node => Math.abs(label.x - node.x) * 2 < label.width + node.width &&
        Math.abs(label.y - node.y) * 2 < label.height + node.height).length
      for (const other of layout.edges) {
        if (other.label && other.index > first.index &&
          Math.abs(label.x - other.label.x) * 2 < label.width + other.label.width &&
          Math.abs(label.y - other.label.y) * 2 < label.height + other.label.height) labelConflicts++
        for (let i = 1; i < other.points.length; i++) if (throughBox(other.points[i - 1], other.points[i], label)) labelConflicts++
      }
    }
  }
  return { crossings, overlaps, labelConflicts, nodePenetrations }
}

/** Evaluate complete routing plans so a locally shorter return cannot worsen the whole graph. */
export function layoutFlow(flow: FlowSpec, fontSize: number, positions?: FlowPositions): FlowLayout {
  const score = (layout: FlowLayout) => {
    const quality = flowLayoutQuality(layout)
    return (flow.edges.length - layout.edges.length) * 1e9 + quality.nodePenetrations * 1e8 +
      quality.labelConflicts * 1e6 + quality.crossings * 200 + quality.overlaps * 450
  }
  const bendsOf = (layout: FlowLayout) => layout.edges.reduce((sum, edge) => sum + edge.points.length - 2, 0)
  let best: FlowLayout | null = null
  let bestScore = Infinity
  let bestBends = Infinity
  let bestArea = Infinity
  const consider = (layout: FlowLayout) => {
    const value = score(layout)
    const bends = bendsOf(layout)
    const area = layout.bounds.width * layout.bounds.height
    if (
      value < bestScore
      || (value === bestScore && bends < bestBends)
      || (value === bestScore && bends === bestBends && area < bestArea)
    ) {
      best = layout
      bestScore = value
      bestBends = bends
      bestArea = area
    }
    return value
  }

  const initial = buildFlow(flow, fontSize, 'left', false, DEFAULT_PORT_POLICY, false, positions)
  consider(initial)
  const simple = !initial.edges.some(edge => edge.backward) && bestScore === 0
  consider(buildFlow(flow, fontSize, 'left', false, DEFAULT_PORT_POLICY, true, positions))
  if (!simple) {
    if (flow.nodes.length <= 16) {
      consider(buildFlow(flow, fontSize, 'balanced', false, DEFAULT_PORT_POLICY, true, positions))
      consider(buildFlow(flow, fontSize, 'right', false, DEFAULT_PORT_POLICY, true, positions))
    }
    consider(buildFlow(flow, fontSize, 'right', false, DEFAULT_PORT_POLICY, false, positions))
    consider(buildFlow(flow, fontSize, 'balanced', false, DEFAULT_PORT_POLICY, false, positions))
    consider(buildFlow(flow, fontSize, 'left', true, DEFAULT_PORT_POLICY, false, positions))
    consider(buildFlow(flow, fontSize, 'right', true, DEFAULT_PORT_POLICY, false, positions))
    consider(buildFlow(flow, fontSize, 'balanced', true, DEFAULT_PORT_POLICY, false, positions))
  }
  if (!simple && bestScore > 0) {
    const numeric = flow.nodes.some(node => /\d{2}/.test(node.id))
    if (numeric) consider(buildFlow(flow, fontSize, 'left', true, DEFAULT_PORT_POLICY, true, positions))
    if (numeric || flow.nodes.length > 16) consider(buildFlow(flow, fontSize, 'balanced', numeric, DEFAULT_PORT_POLICY, true, positions))
    const chain = continuousRows(flow)
    if (chain && chain.some(([id], i) => best?.nodes[i]?.id !== id || best.nodes[i].rank !== i)) {
      consider(buildFlow(flow, fontSize, 'balanced', false, DEFAULT_PORT_POLICY, true, positions, chain))
    }
    if (!chain && bestScore > 0) {
      const rows = forkLevels(flow) ?? layers(flow, true)
      if (rows.some(row => row.length > 1)) {
        const limit = flow.edges.length <= 24 ? 10 : 2
        // With fixed centers, changing the order within a layer cannot improve routing.
        const fixed = positions && flow.nodes.every(n => positions[n.id])
        const orders = fixed ? [rows] : branchOrders(flow, rows).slice(0, limit)
        const ranks = new Map(rows.flatMap((row, rank) => row.map(id => [id, rank] as const)))
        const hasBypass = flow.edges.some(edge => ranks.get(edge.to)! - ranks.get(edge.from)! > 1 &&
          flow.edges.some(other => other !== edge && other.to === edge.to))
        for (const order of orders) {
          if (hasBypass) {
            consider(buildFlow(flow, fontSize, 'balanced', false, { ...DEFAULT_PORT_POLICY, legacy: false, outsideMerges: true }, true, positions, order))
          }
          consider(buildFlow(flow, fontSize, 'balanced', false, { ...DEFAULT_PORT_POLICY, legacy: false }, true, positions, order))
          if (!bestScore) break
        }
      }
    }
  }
  // Broader port search only when the core set still has defects.
  if (!simple && bestScore > 0 && flow.nodes.length <= 12) {
    const extras: FlowLayout[] = []
    for (const returnsFirst of [true, false]) for (const strategy of ['left', 'right'] as const) {
      extras.push(buildFlow(flow, fontSize, strategy, false, { ...DEFAULT_PORT_POLICY, legacy: false, returnsFirst }, true, positions))
    }
    for (const reverseDepth of [false, true]) for (const returnsFirst of [true, false]) for (const bottomBranches of [false, true]) {
      const ports = { legacy: false, reverseDepth, returnsFirst, bottomBranches }
      for (const strategy of ['left', 'right', 'balanced'] as const) {
        extras.push(buildFlow(flow, fontSize, strategy, false, ports, false, positions))
      }
    }
    for (const layout of extras) consider(layout)
  }
  return best!
}

/** Keep node centers fixed (drag fine-tune) and only re-route orthogonal edges. */
export function layoutFlowFixed(flow: FlowSpec, fontSize: number, positions: FlowPositions): FlowLayout {
  return layoutFlow(flow, fontSize, positions)
}
