import { expect, it } from 'vitest'
import Graph from 'graphology'
import { LayoutMotion } from '../layout-motion'
import {
  DEFAULT_FORCES,
  edgeWeight,
  initialDiskPosition,
  layoutSettings,
  type RendererForces,
} from '../force-model'

// Test the installed FA2 0.10.1 worker protocol without resetting velocity on
// every tick. Its public synchronous assign({ iterations: 1 }) rebuilds matrices.
// @ts-expect-error FA2 exposes this implementation without TypeScript declarations.
import iterate from 'graphology-layout-forceatlas2/iterate'
// @ts-expect-error FA2 exposes worker matrix helpers without TypeScript declarations.
import helpers from 'graphology-layout-forceatlas2/helpers'

interface Point {
  x: number
  y: number
}

function tree(count: number) {
  const graph = new Graph({ type: 'undirected' })
  for (let index = 0; index < count; index++) {
    graph.addNode(String(index), { ...initialDiskPosition(index, count), size: 1 })
  }
  for (let index = 1; index < count; index++) {
    graph.addEdge(String(index), String(Math.floor((index - 1) / 2)))
  }
  return graph
}

function simulate(graph: Graph, forces: RendererForces, duration: number, pinned?: Point) {
  const motion = new LayoutMotion()
  motion.reset(graph.mapNodes((key, attrs) => [key, { x: attrs.x, y: attrs.y }] as const))
  motion.reheat(duration, 0)
  if (pinned) motion.pin('0', pinned)
  const matrices = helpers.graphToByteArrays(graph, () => edgeWeight(forces, 'wikilink'))
  const settings = layoutSettings(forces, graph.order)
  let maximumStep = 0
  for (let now = 8; now <= duration; now += 8) {
    const previous = new Map(graph.mapNodes((key, attrs) => [key, { x: attrs.x, y: attrs.y }]))
    iterate(settings, matrices.nodes, matrices.edges)
    motion.beginBatch(now, forces.distance)
    helpers.assignLayoutChanges(graph, matrices.nodes, (key: string, attrs: Point) => ({
      ...attrs,
      ...motion.accept(key, attrs),
    }))
    motion.endBatch(now)
    // The real supervisor feeds positions accepted by outputReducer back to the worker.
    helpers.readGraphPositions(graph, matrices.nodes)
    graph.forEachNode((key, attrs) => {
      const old = previous.get(key)!
      if (!pinned || key !== '0') {
        maximumStep = Math.max(maximumStep, Math.hypot(attrs.x - old.x, attrs.y - old.y))
      }
    })
    if (pinned) expect(graph.getNodeAttributes('0')).toMatchObject(pinned)
    if (motion.isSettled(now)) break
  }
  return maximumStep
}

function meanEdgeLength(graph: Graph): number {
  let total = 0
  graph.forEachEdge((_key, _attrs, source, target) => {
    const a = graph.getNodeAttributes(source)
    const b = graph.getNodeAttributes(target)
    total += Math.hypot(a.x - b.x, a.y - b.y)
  })
  return total / graph.size
}

it.each([3, 24])(
  'moves neighboring nodes during a drag in a %i-node graph, within a per-time motion cap',
  (count) => {
    const graph = tree(count)
    simulate(graph, DEFAULT_FORCES, 5500)
    const original = new Map(graph.mapNodes((key, attrs) => [key, { x: attrs.x, y: attrs.y }]))
    const center = original.get('0')!
    const pinned = { x: center.x + 60, y: center.y }
    graph.mergeNodeAttributes('0', pinned)
    const maximumStep = simulate(graph, DEFAULT_FORCES, 3200, pinned)
    const neighborMotion = graph.neighbors('0').map((key) => {
      const old = original.get(key)!
      const current = graph.getNodeAttributes(key)
      return Math.hypot(current.x - old.x, current.y - old.y)
    })
    expect(Math.max(...neighborMotion)).toBeGreaterThan(5)
    expect(maximumStep).toBeLessThanOrEqual(DEFAULT_FORCES.distance * 1.6 * 0.008 + 0.00001)
    expect(graph.getNodeAttributes('0')).toMatchObject(pinned)
  },
)

it('responds to link and distance changes within one interaction cycle even on a small graph', () => {
  const linked = tree(3)
  simulate(linked, { ...DEFAULT_FORCES, link: 0.25 }, 5500)
  const looseLength = meanEdgeLength(linked)
  simulate(linked, { ...DEFAULT_FORCES, link: 2 }, 3200)
  expect(meanEdgeLength(linked)).toBeLessThan(looseLength - 1)

  const spaced = tree(3)
  simulate(spaced, { ...DEFAULT_FORCES, distance: 20 }, 5500)
  const shortLength = meanEdgeLength(spaced)
  simulate(spaced, { ...DEFAULT_FORCES, distance: 120 }, 3200)
  expect(meanEdgeLength(spaced)).toBeGreaterThan(shortLength + 5)
})
