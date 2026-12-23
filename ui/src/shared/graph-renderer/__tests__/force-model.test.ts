import { expect, it } from 'vitest'
import Graph from 'graphology'
import forceAtlas2 from 'graphology-layout-forceatlas2'
import {
  DEFAULT_FORCES,
  buildGrowthOrder,
  edgeWeight,
  initialDiskPosition,
  layoutRadius,
  layoutSettings,
  type RendererForces,
} from '../force-model'

function settle(forces: RendererForces) {
  const graph = new Graph({ type: 'undirected' })
  for (let i = 0; i < 24; i++) graph.addNode(String(i), initialDiskPosition(i, 24))
  for (let i = 1; i < 24; i++) graph.addEdge(String(i), String(Math.floor((i - 1) / 2)))
  forceAtlas2.assign(graph, {
    iterations: 800,
    settings: layoutSettings(forces, graph.order),
    getEdgeWeight: () => edgeWeight(forces, 'wikilink'),
  })
  let totalLength = 0
  graph.forEachEdge((_key, _attrs, source, target) => {
    const a = graph.getNodeAttributes(source)
    const b = graph.getNodeAttributes(target)
    totalLength += Math.hypot(a.x - b.x, a.y - b.y)
  })
  return { graph, meanLength: totalLength / graph.size }
}

it('increases actual FA2 attraction when the connection slider rises', () => {
  const loose = settle({ ...DEFAULT_FORCES, link: 0.25 })
  const tight = settle({ ...DEFAULT_FORCES, link: 2 })
  expect(tight.meanLength).toBeLessThan(loose.meanLength * 0.95)
  expect(edgeWeight({ ...DEFAULT_FORCES, link: 0 }, 'wikilink')).toBe(0)
})

it('spreads actual FA2 linked nodes farther apart when distance increases', () => {
  const near = settle({ ...DEFAULT_FORCES, distance: 20 })
  const far = settle({ ...DEFAULT_FORCES, distance: 120 })
  expect(far.meanLength).toBeGreaterThan(near.meanLength * 1.25)
})

it('does not inflate a reciprocal relationship or make a modest hub dominate node mass', () => {
  const single = edgeWeight(DEFAULT_FORCES, 'wikilink')
  expect(edgeWeight(DEFAULT_FORCES, 'wikilink', 2) * 2).toBeCloseTo(single)
  // FA2 node mass is 1 + the sum of incident weights. A 100-link hub stays near unit mass.
  expect(1 + 100 * single).toBeLessThan(2)
  expect(edgeWeight(DEFAULT_FORCES, 'taxonomy')).toBeLessThan(single)
})

it('keeps coordinates finite when every force slider is zero', () => {
  const { graph } = settle({ center: 0, repel: 0, link: 0, distance: 55 })
  graph.forEachNode((_key, attrs) => {
    expect(Number.isFinite(attrs.x)).toBe(true)
    expect(Number.isFinite(attrs.y)).toBe(true)
  })
})

it('seeds a centered deterministic disk with room for settling', () => {
  const positions = Array.from({ length: 40 }, (_, i) => initialDiskPosition(i, 40))
  expect(positions[0]).toEqual({ x: 0, y: 0 })
  expect(initialDiskPosition(0, 1)).toEqual({ x: 0, y: 0 })
  expect(new Set(positions.map(({ x, y }) => `${x},${y}`)).size).toBe(40)
  expect(positions).toEqual(Array.from({ length: 40 }, (_, i) => initialDiskPosition(i, 40)))
  for (const { x, y } of positions) expect(Math.hypot(x, y)).toBeLessThan(layoutRadius(40))
})

it('grows connected neighborhoods breadth-first before starting the next component', () => {
  const neighbors: Record<string, string[]> = {
    hub: ['b', 'a'],
    a: ['leaf', 'hub'],
    b: ['hub'],
    leaf: ['a'],
    x: ['y'],
    y: ['x'],
  }
  const nodes = ['y', 'b', 'hub', 'leaf', 'x', 'a']
  const degree = (key: string) => (key === 'hub' ? 3 : neighbors[key]!.length)
  const order = buildGrowthOrder(nodes, (key) => neighbors[key]!, degree)
  expect(order).toEqual(['hub', 'a', 'b', 'leaf', 'x', 'y'])
  expect(
    buildGrowthOrder([...nodes].reverse(), (key) => [...neighbors[key]!].reverse(), degree),
  ).toEqual(order)
})

it('ignores duplicate and out-of-scope neighbors when ordering a filtered graph', () => {
  expect(
    buildGrowthOrder(
      ['a', 'b', 'a'],
      () => ['b', 'missing', 'a', 'b'],
      () => 1,
    ),
  ).toEqual(['a', 'b'])
  expect(
    buildGrowthOrder(
      [],
      () => [],
      () => 0,
    ),
  ).toEqual([])
})
