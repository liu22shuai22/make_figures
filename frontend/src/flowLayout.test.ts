import { describe, expect, it } from 'vitest'
import { flowLayoutQuality, passesThroughNode, layoutFlow, layoutFlowFixed, type Box, type Point } from './flowLayout'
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
  it('keeps approval columns straight and branch captions beside their outgoing lines', () => {
    const spec = { ...cases.approvalLoop, nodes: cases.approvalLoop.nodes.map((node, i) => ({
      ...node, label: ['员工提交报销申请', '经理审批', '财务付款', '结束', '员工补充材料', '再次提交给经理审批'][i],
    })) }
    const layout = layoutFlow(spec, 10.5)
    expect(flowLayoutQuality(layout)).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
    for (const index of [0, 3, 4]) expect(layout.edges[index].points).toHaveLength(2)
    for (const index of [1, 2]) {
      const { points, label } = layout.edges[index]
      expect(label).toBeTruthy()
      expect(points.length).toBeGreaterThanOrEqual(2)
      expect(points.length).toBeLessThanOrEqual(3)
      const verticalSeg = points.slice(1).map((point, i) => ({ a: points[i], b: point }))
        .find(segment => segment.a.x === segment.b.x)
      expect(verticalSeg).toBeTruthy()
      expect(label!.y).toBeGreaterThan(Math.min(verticalSeg!.a.y, verticalSeg!.b.y))
      expect(label!.y).toBeLessThan(Math.max(verticalSeg!.a.y, verticalSeg!.b.y))
      expect(Math.abs(label!.x - verticalSeg!.a.x) - label!.width / 2).toBeCloseTo(7)
    }
  })
  it('keeps same-column forward edges vertical even when a side return shares the node', () => {
    const spec = graph(
      ['start', 'process', 'process', 'decision', 'decision', 'process', 'end'],
      [
        [0, 1], [1, 2], [2, 3], [3, 4, '不受影响'], [3, 6, '受影响'],
        [4, 5, '超过规定天数'], [4, 1, '修改后重新提交'], [5, 6],
      ],
    )
    spec.nodes = spec.nodes.map((node, i) => ({
      ...node,
      label: ['员工提交请假申请', '填写类型时间事由并上传证明', '直属主管审批', '工作安排是否受影响',
        '请假是否超过规定天数', '提交至更高层级审批', '结束'][i],
    }))
    const layout = layoutFlow(spec, 10.5)
    expect(flowLayoutQuality(layout)).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
    for (const index of [0, 1, 2]) {
      const points = layout.edges.find(edge => edge.index === index)!.points
      expect(points).toHaveLength(2)
      expect(points[0].x).toBe(points[1].x)
    }
  })
  it('drops a same-column decision branch straight instead of jogging aside', () => {
    const spec: FlowSpec = {
      title: '商品下单与支付业务流程图',
      nodes: [
        { id: 'n0', label: '开始', type: 'start' },
        { id: 'n1', label: '选择商品及购买数量', type: 'process' },
        { id: 'n2', label: '库存是否充足', type: 'decision' },
        { id: 'n3', label: '调整购买数量', type: 'process' },
        { id: 'n4', label: '预留库存并创建订单', type: 'process' },
        { id: 'n5', label: '顾客发起支付', type: 'process' },
        { id: 'n6', label: '支付是否成功', type: 'decision' },
        { id: 'n7', label: '确认订单并扣减库存', type: 'process' },
        { id: 'n8', label: '发送订单通知', type: 'process' },
        { id: 'n9', label: '结束', type: 'end' },
        { id: 'n10', label: '是否继续支付', type: 'decision' },
        { id: 'n11', label: '释放库存并取消订单', type: 'process' },
      ],
      edges: [
        { from: 'n0', to: 'n1', label: '' },
        { from: 'n1', to: 'n2', label: '' },
        { from: 'n2', to: 'n3', label: '否' },
        { from: 'n3', to: 'n1', label: '返回' },
        { from: 'n2', to: 'n4', label: '是' },
        { from: 'n4', to: 'n5', label: '' },
        { from: 'n5', to: 'n6', label: '' },
        { from: 'n6', to: 'n7', label: '是' },
        { from: 'n7', to: 'n8', label: '' },
        { from: 'n8', to: 'n9', label: '' },
        { from: 'n6', to: 'n10', label: '否' },
        { from: 'n10', to: 'n5', label: '是' },
        { from: 'n10', to: 'n11', label: '否' },
        { from: 'n11', to: 'n9', label: '' },
      ],
    }
    const layout = layoutFlow(spec, 10.5)
    const pay = layout.nodes.find(node => node.id === 'n6')!
    const confirm = layout.nodes.find(node => node.id === 'n7')!
    expect(pay.x).toBe(confirm.x)
    const yes = layout.edges.find(edge => edge.index === 7)!
    expect(yes.points).toHaveLength(2)
    expect(yes.points[0].x).toBe(yes.points[1].x)
    expect(yes.points[0].x).toBe(pay.x)
  })
  it('keeps the main merge parent straight while side branches enter aside', () => {
    const spec = graph(
      ['start', 'decision', 'process', 'process', 'end'],
      [
        [0, 1], [1, 2, '超过规定天数'], [1, 3, '未超过规定天数'], [2, 3], [3, 4],
      ],
    )
    spec.nodes = spec.nodes.map((node, i) => ({
      ...node,
      label: ['开始', '请假是否超过规定天数', '部门负责人审批', 'HR审核余额证明合规性', '结束'][i],
    }))
    const layout = layoutFlow(spec, 10.5)
    expect(flowLayoutQuality(layout)).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
    const main = layout.edges.find(edge => edge.index === 3)!
    expect(main.points).toHaveLength(2)
    expect(main.points[0].x).toBe(main.points[1].x)
    const side = layout.edges.find(edge => edge.index === 2)!
    expect(side.points.length).toBeGreaterThan(2)
  })
  it('aligns single-parent branch chains so their drops stay vertical', () => {
    const spec = graph(
      ['start', 'decision', 'process', 'process', 'process', 'process', 'end'],
      [
        [0, 1], [1, 2, '通过'], [1, 3, '驳回'], [2, 4], [3, 5], [4, 6], [5, 6],
      ],
    )
    const layout = layoutFlow(spec, 10.5)
    expect(flowLayoutQuality(layout)).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
    const left = layout.nodes.find(node => node.id === 'n2')!
    const leftChild = layout.nodes.find(node => node.id === 'n4')!
    const right = layout.nodes.find(node => node.id === 'n3')!
    const rightChild = layout.nodes.find(node => node.id === 'n5')!
    expect(leftChild.x).toBe(left.x)
    expect(rightChild.x).toBe(right.x)
    for (const index of [3, 4]) {
      const points = layout.edges.find(edge => edge.index === index)!.points
      expect(points).toHaveLength(2)
      expect(points[0].x).toBe(points[1].x)
    }
  })
  for (const [name, spec] of Object.entries(cases)) {
    it(`preserves all nodes and routes without node penetration for ${name}`, () => {
      const layout = layoutFlow(spec, 10.5)
      expect(layout.nodes).toHaveLength(spec.nodes.length)
      expect(layout.edges).toHaveLength(spec.edges.length)
      for (const route of layout.edges) {
        for (let i = 1; i < route.points.length; i++) {
          const a = route.points[i - 1], b = route.points[i]
          expect(a.x === b.x || a.y === b.y).toBe(true)
          for (const node of layout.nodes) expect(passesThroughNode(a, b, node), `${name}: edge ${route.index} crosses ${node.id}`).toBe(false)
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
  it('separates outgoing branch ports and incoming merge ports', () => {
    const layout = layoutFlow(cases.splitJoin, 10.5)
    const branchA = layout.edges.find(edge => edge.index === 1)!
    const branchB = layout.edges.find(edge => edge.index === 2)!
    expect(branchA.points[0]).not.toEqual(branchB.points[0])
    const mergeA = layout.edges.find(edge => edge.index === 3)!
    const mergeB = layout.edges.find(edge => edge.index === 4)!
    expect(mergeA.points[mergeA.points.length - 1]).not.toEqual(mergeB.points[mergeB.points.length - 1])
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
  it('routes a rejected approval around the amount branches and the financial merge', () => {
    const spec = graph([
      'start', 'process', 'decision', 'decision', 'process', 'process', 'process', 'process',
      'process', 'process', 'decision', 'process', 'process', 'process', 'decision', 'process', 'process', 'end',
    ], [
      [0, 1], [1, 2], [2, 12, '驳回'], [2, 3, '批准'], [12, 1, '重新提交'],
      [3, 4, '小额'], [3, 5, '中额'], [3, 6, '大额'], [4, 10], [5, 7], [7, 10],
      [6, 8], [8, 9], [9, 10], [10, 12, '有误退回'], [10, 11, '正确'], [11, 13],
      [13, 14], [14, 16, '合格'], [14, 15, '不合格'], [16, 17], [15, 14, '换货后返回质检'],
    ])
    const labels = '开始 提交采购单 部门主管审核 按金额分路 财务核对 采购询价 法务审查 财务核对 总经理批准 财务核对 财务核对结果 下单 修改采购单 到货 质检 换货 入库 结束'.split(' ')
    spec.nodes.forEach((node, i) => { node.label = labels[i] })
    const layout = layoutFlow(spec, 10.5)
    const positions = Object.fromEntries(layout.nodes.map(({ id, x, y }) => [id, { x, y }]))
    for (const result of [layout, layoutFlowFixed(spec, 10.5, positions)]) {
      expect(result.edges).toHaveLength(spec.edges.length)
      expect(flowLayoutQuality(result)).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
    }
  })

  it('routes early exits outside the shorter refund and evidence retry loops', () => {
    const spec = graph([
      'start', 'process', 'decision', 'process', 'decision', 'process', 'decision',
      'process', 'decision', 'process', 'decision', 'process', 'process', 'end',
    ], [
      [0, 1], [1, 2], [2, 3, '超期'], [3, 13], [2, 4, '在期内'], [4, 5, '缺失'],
      [5, 4, '补交后'], [4, 6, '齐全'], [6, 7, '需退货'], [7, 8], [8, 9, '验货失败'],
      [9, 13], [8, 10, '验货通过'], [6, 10, '无需退货'], [10, 11, '退款失败'],
      [11, 10, '核对后'], [10, 12, '退款成功'], [12, 13],
    ])
    const labels = '开始 登记申请 是否在售后期内 拒绝申请 审核凭证 通知补交 是否需要退货 收货验货 验货是否通过 退回给客户 退款 重新核对账户 通知客户 结束'.split(' ')
    spec.nodes.forEach((node, i) => { node.label = labels[i] })
    const layout = layoutFlow(spec, 10.5)
    const fixed = Object.fromEntries(layout.nodes.map(({ id, x, y }) => [id, { x, y }]))
    for (const result of [layout, layoutFlowFixed(spec, 10.5, fixed)]) {
      expect(result.edges).toHaveLength(spec.edges.length)
      expect(flowLayoutQuality(result)).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
    }
  })

  it('keeps three fulfilment chains vertical when an adjacent branch terminates early', () => {
    const spec = graph([
      'start', 'decision', 'process', 'end', ...Array<NodeKind>(8).fill('process'),
      'decision', 'process', 'process', 'end',
    ], [
      [0, 1], [1, 2, '否'], [2, 3], [1, 4, '是'], [4, 5], [4, 6], [4, 7],
      [5, 8], [6, 9], [7, 10], [8, 11], [9, 11], [10, 11], [11, 12],
      [12, 13, '是'], [12, 14, '否'], [13, 15], [14, 15],
    ])
    const labels = '开始 库存是否充足 通知缺货 结束 备货 物流预约 财务核款 仓库拣货 确认运力 开票 复核 发货 是否签收 归档 退货退款 结束'.split(' ')
    spec.nodes.forEach((node, i) => { node.label = labels[i] })
    for (const size of [10.5, 18]) {
      const result = layoutFlow(spec, size)
      expect(result.edges).toHaveLength(spec.edges.length)
      expect(flowLayoutQuality(result)).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
      for (const index of [7, 8, 9]) {
        const points = result.edges.find(edge => edge.index === index)!.points
        expect(points).toHaveLength(2)
        expect(points[0].x).toBe(points[1].x)
      }
    }
  })

  it('keeps three parallel branches readable across shared steps and returns', () => {
    const extras: [number, number][][] = [
      [[5, 10], [2, 6], [8, 3]], [[3, 7], [6, 8]], [[5, 9], [8, 4]], [[5, 10], [2, 6]],
      [[3, 7], [4, 5], [8, 4]], [[3, 7], [4, 5], [7, 8]],
      [[3, 7], [5, 10], [2, 7], [4, 5], [8, 4]], [[3, 5], [3, 7], [6, 10]],
      [[3, 5], [7, 8], [4, 6], [3, 7], [8, 2]], [[3, 5], [5, 10]],
      [[3, 5], [4, 5], [6, 10], [2, 7], [8, 2]], [[4, 6], [5, 9]],
    ]
    let total = 0
    for (const links of extras) {
      const spec = graph(['start', 'decision', ...Array<NodeKind>(10).fill('process'), 'end'], [
        [0, 1], [1, 2], [1, 3], [1, 4], [2, 5], [3, 6], [4, 7], [5, 8], [6, 9], [7, 10],
        [8, 11], [9, 11], [10, 11], [11, 12], ...links,
      ])
      const layout = layoutFlow(spec, 10.5)
      expect(layout.edges).toHaveLength(spec.edges.length)
      const quality = flowLayoutQuality(layout)
      expect(quality.overlaps + quality.nodePenetrations).toBe(0)
      expect(quality.crossings).toBeLessThanOrEqual(4)
      const centers = Object.fromEntries(layout.nodes.map(({ id, x, y }) => [id, { x, y }]))
      const fixed = layoutFlowFixed(spec, 10.5, centers)
      expect(flowLayoutQuality(fixed)).toEqual(quality)
      for (const { id, x, y } of fixed.nodes) expect({ x, y }).toEqual(centers[id])
      total += quality.crossings
    }
    expect(total).toBeLessThanOrEqual(12)
  })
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
      const quality = flowLayoutQuality(layout)
      expect(quality.nodePenetrations).toBe(0)
      if (seed === 2) expect(quality.labelConflicts).toBe(0)
      expect(quality.labelConflicts).toBe(0)
      if (seed === 24) {
        console.info('maximum dense geometry', quality)
        expect(quality.crossings).toBeLessThanOrEqual(65)
        expect(quality.overlaps).toBe(0)
        const fixed = Object.fromEntries(layout.nodes.map(({ id, x, y }) => [id, { x, y }]))
        const rerouted = layoutFlowFixed(spec, 18, fixed)
        expect(flowLayoutQuality(rerouted)).toEqual(quality)
      }
      expect(layout.edges).toHaveLength(pairs.length)
      for (const route of layout.edges) for (let i = 1; i < route.points.length; i++) {
        for (const node of layout.nodes) {
          expect(passesThroughNode(route.points[i - 1], route.points[i], node), `seed ${seed}, edge ${route.index}, node ${node.id}`).toBe(false)
        }
      }
    }, 10000)
  }
})

describe('flow fixed positions', () => {
  it('keeps given node centers and still routes orthogonal edges without penetrating boxes', () => {
    const spec = graph(['start', 'process', 'end'], [[0, 1], [1, 2]])
    const positions = {
      n0: { x: -40, y: 80 },
      n1: { x: 120, y: 220 },
      n2: { x: 40, y: 360 },
    }
    const layout = layoutFlowFixed(spec, 10.5, positions)
    for (const node of layout.nodes) {
      expect(node.x).toBe(positions[node.id as keyof typeof positions].x)
      expect(node.y).toBe(positions[node.id as keyof typeof positions].y)
    }
    expect(layout.edges).toHaveLength(2)
    for (const edge of layout.edges) {
      expect(edge.points.length).toBeGreaterThanOrEqual(2)
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1], b = edge.points[i]
        expect(a.x === b.x || a.y === b.y).toBe(true)
        for (const node of layout.nodes) {
          expect(passesThroughNode(a, b, node)).toBe(false)
        }
      }
    }
    expect(flowLayoutQuality(layout).nodePenetrations).toBe(0)
  })

  it('layoutFlow with partial positions overrides only those nodes', () => {
    const spec = graph(['start', 'process', 'end'], [[0, 1], [1, 2]])
    const auto = layoutFlow(spec, 10.5)
    const moved = { n1: { x: auto.nodes[1].x + 80, y: auto.nodes[1].y + 40 } }
    const layout = layoutFlow(spec, 10.5, moved)
    expect(layout.nodes.find(node => node.id === 'n1')).toMatchObject(moved.n1)
    expect(layout.nodes.find(node => node.id === 'n0')).toMatchObject({
      x: auto.nodes[0].x,
      y: auto.nodes[0].y,
    })
  })
})

describe('flow conflict counters', () => {
  const bounds = { xmin: 0, ymin: 0, width: 20, height: 20 }
  it('counts perpendicular crossings and excludes endpoint-only contact', () => {
    const horizontal = { index: 0, backward: false, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }
    const vertical = { index: 1, backward: false, points: [{ x: 5, y: -5 }, { x: 5, y: 5 }] }
    expect(flowLayoutQuality({ nodes: [], edges: [horizontal, vertical], bounds }).crossings).toBe(1)
    const touching = { ...vertical, points: [{ x: 10, y: 0 }, { x: 10, y: 5 }] }
    expect(flowLayoutQuality({ nodes: [], edges: [horizontal, touching], bounds }).crossings).toBe(0)
  })
  it('counts overlapping line segments', () => {
    const edges = [
      { index: 0, backward: false, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] },
      { index: 1, backward: false, points: [{ x: 4, y: 0 }, { x: 14, y: 0 }] },
    ]
    expect(flowLayoutQuality({ nodes: [], edges, bounds }).overlaps).toBe(1)
  })
  it('counts labels covering lines', () => {
    const edges = [{ index: 0, backward: false, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }],
      label: { x: 5, y: 0, width: 2, height: 2 } }]
    expect(flowLayoutQuality({ nodes: [], edges, bounds }).labelConflicts).toBe(1)
  })
})
