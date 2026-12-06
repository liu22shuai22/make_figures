import { describe, expect, it } from 'vitest'
import { layoutFlow, type Box, type Point } from './flowLayout'
import type { FlowSpec, NodeKind } from './flowSpec'

function graph(types: NodeKind[], pairs: Array<[number, number, string?]>): FlowSpec {
  return {
    title: '布局验收',
    nodes: types.map((type, index) => ({ id: `n${index}`, label: `步骤${index}`, type })),
    edges: pairs.map(([from, to, label = '']) => ({ from: `n${from}`, to: `n${to}`, label })),
  }
}

const cases = {
  splitJoin: graph(['start', 'decision', 'process', 'process', 'end'], [
    [0, 1], [1, 2, '通过'], [1, 3, '驳回'], [2, 4], [3, 4],
  ]),
  approvalLoop: graph(['start', 'decision', 'process', 'end', 'process', 'process'], [
    [0, 1], [1, 2, '通过'], [1, 4, '驳回'], [2, 3], [4, 5], [5, 1, '重新审批'],
  ]),
  nested: graph(['start', 'decision', 'decision', 'process', 'process', 'process', 'end'], [
    [0, 1], [1, 2, '类型甲'], [1, 3, '类型乙'], [2, 4, '通过'], [2, 5, '修改'], [4, 6], [3, 6], [5, 2, '重审'],
  ]),
  multiLoop: graph(['start', 'decision', 'process', 'decision', 'process', 'end'], [
    [0, 1], [1, 2, '通过'], [1, 4, '补充'], [2, 3], [3, 5, '完成'], [3, 1, '退回'], [4, 1, '重提'],
  ]),
  selfLoop: graph(['start', 'process', 'end'], [[0, 1], [1, 1, '重试'], [1, 2]]),
  disconnected: graph(['process', 'process', 'process', 'process'], [[0, 1], [2, 3]]),
}

function passesThrough(a: Point, b: Point, box: Box) {
  const left = box.x - box.width / 2 + 0.01, right = box.x + box.width / 2 - 0.01
  const top = box.y - box.height / 2 + 0.01, bottom = box.y + box.height / 2 - 0.01
  return a.x === b.x
    ? a.x > left && a.x < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom
    : a.y > top && a.y < bottom && Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right
}

describe('flow layout geometry', () => {
  for (const [name, spec] of Object.entries(cases)) {
    it(`preserves all nodes and routes without node penetration for ${name}`, () => {
      const layout = layoutFlow(spec, 10.5)
      expect(layout.nodes).toHaveLength(spec.nodes.length)
      expect(layout.edges).toHaveLength(spec.edges.length)
      for (const route of layout.edges) {
        for (let i = 1; i < route.points.length; i++) {
          const a = route.points[i - 1], b = route.points[i]
          expect(a.x === b.x || a.y === b.y).toBe(true)
          for (const node of layout.nodes) expect(passesThrough(a, b, node), `${name}: edge ${route.index} crosses ${node.id}`).toBe(false)
        }
        if (route.label) for (const node of layout.nodes) {
          expect(Math.abs(route.label.x - node.x) * 2 >= route.label.width + node.width ||
            Math.abs(route.label.y - node.y) * 2 >= route.label.height + node.height).toBe(true)
        }
        if (route.label) for (const other of layout.edges) {
          for (let i = 1; i < other.points.length; i++) {
            expect(passesThrough(other.points[i - 1], other.points[i], route.label), `${name}: label ${route.index} hits edge ${other.index}`).toBe(false)
          }
          if (other.label && other.index !== route.index) {
            expect(Math.abs(route.label.x - other.label.x) * 2 >= route.label.width + other.label.width ||
              Math.abs(route.label.y - other.label.y) * 2 >= route.label.height + other.label.height).toBe(true)
          }
        }
      }
    })
  }
  it('places branches side by side and does not rely on JSON node ordering', () => {
    const result = layoutFlow(cases.splitJoin, 10.5)
    const a = result.nodes.find(node => node.id === 'n2')!, b = result.nodes.find(node => node.id === 'n3')!
    expect(a.y).toBe(b.y)
    expect(a.x).not.toBe(b.x)
    expect(layoutFlow({ ...cases.splitJoin, nodes: [...cases.splitJoin.nodes].reverse() }, 10.5)).toEqual(result)
  })
  it('draws a visible self-loop with distinct boundary endpoints', () => {
    const route = layoutFlow(cases.selfLoop, 10.5).edges.find(edge => edge.index === 1)!
    expect(route.points.length).toBeGreaterThanOrEqual(4)
    expect(route.points[0]).not.toEqual(route.points[route.points.length - 1])
  })
  it('fits the supported maximum node count with long labels and large font', () => {
    const spec = graph(['start', ...Array<NodeKind>(30).fill('process'), 'end'], Array.from({ length: 31 }, (_, index) => [index, index + 1]))
    spec.nodes.forEach(node => { node.label = '这是二十四个中文字以内的完整流程步骤名称' })
    const result = layoutFlow(spec, 18)
    expect(result.nodes).toHaveLength(32)
    expect(result.edges).toHaveLength(31)
    expect(Number.isFinite(result.bounds.height)).toBe(true)
  })
  it('keeps all 64 links at the supported size limit', () => {
    const pairs: Array<[number, number, string?]> = Array.from({ length: 31 }, (_, index) => [index, index + 1])
    for (let index = 2; index < 32; index++) pairs.push([index, 1, `返回${index}`])
    pairs.push([4, 2], [8, 3], [16, 4])
    const result = layoutFlow(graph(['start', ...Array<NodeKind>(30).fill('process'), 'end'], pairs), 10.5)
    expect(result.edges).toHaveLength(64)
  })
})

describe('flow layout batch regression', () => {
  for (let seed = 1; seed <= 24; seed++) {
    it(`routes seeded branched and cyclic graph ${seed} without losing edges or crossing nodes`, () => {
      let state = seed
      const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296 }
      const count = 8 + seed
      const pairs: Array<[number, number, string?]> = Array.from({ length: count - 1 }, (_, index) => [index, index + 1])
      while (pairs.length < Math.min(64, count * 2)) {
        const from = 1 + Math.floor(random() * (count - 2))
        const to = 1 + Math.floor(random() * (count - 2))
        if (from === to || pairs.some(pair => pair[0] === from && pair[1] === to)) continue
        pairs.push([from, to, `条件${pairs.length}`])
      }
      const spec = graph(['start', ...Array<NodeKind>(count - 2).fill('decision'), 'end'], pairs)
      spec.nodes.sort(() => random() - 0.5)
      const layout = layoutFlow(spec, seed % 2 ? 10.5 : 18)
      expect(layout.edges).toHaveLength(pairs.length)
      for (const route of layout.edges) for (let i = 1; i < route.points.length; i++) {
        for (const node of layout.nodes) {
          expect(passesThrough(route.points[i - 1], route.points[i], node), `seed ${seed}, edge ${route.index}, node ${node.id}`).toBe(false)
        }
      }
    }, 10000)
  }
})
