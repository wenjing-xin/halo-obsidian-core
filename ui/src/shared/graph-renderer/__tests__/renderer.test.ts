import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GraphPayload } from '../types'
const state = vi.hoisted(() => ({ sigma: null as any, layout: null as any }))
vi.mock('sigma/primitives', () => ({ DEFAULT_PRIMITIVES: { nodes: {}, edges: {} } }))
vi.mock('sigma/rendering', () => ({ extremityArrow: () => ({ name: 'arrow' }) }))
vi.mock('sigma/types', () => ({ DEFAULT_STYLES: { nodes: {} } }))
vi.mock('sigma', () => ({
  default: class {
    handlers: Record<string, (...args: any[]) => void> = {}
    options: any
    graph: any
    constructor(graph: any, container: HTMLElement, options: any) {
      const canvas = document.createElement('canvas')
      const mouse = document.createElement('div')
      mouse.className = 'sigma-mouse'
      canvas.style.position = mouse.style.position = 'absolute'
      container.append(canvas, mouse)
      this.graph = graph
      this.options = options
      state.sigma = this
    }
    on(name: string, callback: (...args: any[]) => void) {
      this.handlers[name] = callback
    }
    refresh = vi.fn()
    scheduleRefresh = vi.fn()
    setSettings = vi.fn()
    setCustomBBox = vi.fn()
    resize = vi.fn()
    kill = vi.fn()
    getCamera = vi.fn(() => ({ reset: vi.fn(), animate: vi.fn(), ratio: 1, x: 0, y: 0 }))
  },
}))
vi.mock('graphology-layout-forceatlas2/worker', () => ({
  default: class {
    settings: any
    options: any
    running = false
    start = vi.fn(() => (this.running = true))
    stop = vi.fn(() => (this.running = false))
    kill = vi.fn(() => (this.running = false))
    isRunning = () => this.running
    constructor(_graph: any, options: any) {
      this.options = options
      this.settings = options.settings
      state.layout = this
    }
  },
}))
import { GraphRenderer } from '../renderer'
let renderer: GraphRenderer
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  renderer = new GraphRenderer(document.createElement('div'))
})
afterEach(() => {
  renderer.destroy()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const payload: GraphPayload = {
  nodes: ['focus', 'neighbor', 'other'].map((id) => ({
    id,
    title: id,
    type: 'post',
    degree: 2,
    size: 2,
    categories: [],
    tags: [],
  })),
  edges: [
    { id: 'forward', source: 'focus', target: 'neighbor', type: 'wikilink' },
    { id: 'back', source: 'neighbor', target: 'focus', type: 'wikilink' },
  ],
  brokenNodes: [],
  brokenEdges: [],
  categoryPalette: [],
  totalPosts: 3,
  truncated: false,
}
function display(id: string) {
  return state.sigma.options.nodeReducer(id, { opacity: 1, color: '#666' })
}
it('disables the native hover card, shadow, padding and label background', () => {
  expect(state.sigma.options.styles.nodes).toMatchObject({
    backdropVisibility: 'hidden',
    backdropColor: 'transparent',
    backdropShadowColor: 'transparent',
    backdropShadowBlur: 0,
    backdropPadding: 0,
    labelBackgroundColor: 'transparent',
    labelBackgroundPadding: 0,
  })
})
it('anchors canvas and picking layers at zero inside centered article content', () => {
  const container = document.createElement('div')
  container.style.textAlign = 'center'
  const centered = new GraphRenderer(container)
  for (const layer of container.querySelectorAll<HTMLElement>('canvas, .sigma-mouse')) {
    expect(layer.style.left).toBe('0px')
    expect(layer.style.top).toBe('0px')
    expect(layer.style.margin).toBe('0px')
    expect(layer.style.display).toBe('block')
  }
  centered.destroy()
})
it('shows plain titles below the purple focus and gray neighbors, fading unrelated titles', () => {
  renderer.setData(payload)
  state.sigma.handlers.enterNode({ node: 'focus' })
  vi.advanceTimersByTime(2000)
  expect(display('focus')).toMatchObject({
    color: '#9164f5',
    labelPosition: 'below',
    labelBackgroundColor: 'transparent',
    labelVisibility: 'visible',
  })
  expect(display('neighbor')).toMatchObject({
    color: '#5c5c5c',
    labelVisibility: 'visible',
    labelColor: 'rgba(48, 48, 48, 1)',
  })
  expect(display('other').opacity).toBeCloseTo(0.18)
  expect(display('other').labelColor).toContain('0.28')
  expect(display('other').labelVisibility).toBe('auto')
  state.sigma.handlers.leaveNode()
  vi.advanceTimersByTime(2000)
  expect(display('focus').color).toBe('#5c5c5c')
  expect(display('other').opacity).toBeUndefined()
})
it('preserves reciprocal links and still shows hovered titles when labels are off', () => {
  renderer.setData(payload)
  expect(state.sigma.graph.size).toBe(2)
  renderer.setOptions({ showLabels: false })
  state.sigma.handlers.enterNode({ node: 'focus' })
  expect(display('focus').labelVisibility).toBe('hidden')
  vi.advanceTimersByTime(2000)
  expect(display('focus').labelVisibility).toBe('visible')
  expect(display('neighbor').labelVisibility).toBe('hidden')
  expect(state.sigma.options.settings.renderLabels).toBe(false)
  expect(state.sigma.setSettings).not.toHaveBeenCalled()
  expect(display('focus').label).toBeNull()
  expect(state.sigma.graph.getNodeAttribute('focus', 'label')).toBe('focus')
})

it('reveals nodes one at a time from deterministic disk positions', () => {
  renderer.setData(payload)

  const graph = state.sigma.graph
  const positions = graph
    .nodes()
    .map((id: string) => [graph.getNodeAttribute(id, 'x'), graph.getNodeAttribute(id, 'y')])
  expect(new Set(positions.map((position: number[]) => position.join(','))).size).toBe(3)
  expect((renderer as any).nodeGrowthTarget.get('focus')).toBe(1)
  expect((renderer as any).nodeGrowthTarget.get('neighbor')).toBe(0)
  expect((renderer as any).nodeGrowthTarget.get('other')).toBe(0)
  expect((renderer as any).edgeGrowthTarget.get('forward')).toBe(0)
  expect(display('neighbor')).toMatchObject({ opacity: 0, labelVisibility: 'hidden' })

  vi.advanceTimersByTime(61)
  expect((renderer as any).nodeGrowthTarget.get('neighbor')).toBe(1)
  expect((renderer as any).nodeGrowthTarget.get('other')).toBe(0)
  expect((renderer as any).edgeGrowthTarget.get('forward')).toBe(1)
})

it('replays the reveal without randomizing positions and applies force settings live', () => {
  renderer.setData(payload)
  const graph = state.sigma.graph
  const before = graph
    .nodes()
    .map((id: string) => [graph.getNodeAttribute(id, 'x'), graph.getNodeAttribute(id, 'y')])

  renderer.replay()
  expect(
    graph
      .nodes()
      .map((id: string) => [graph.getNodeAttribute(id, 'x'), graph.getNodeAttribute(id, 'y')]),
  ).toEqual(before)
  expect((renderer as any).nodeGrowthTarget.get('focus')).toBe(1)
  expect((renderer as any).nodeGrowthTarget.get('neighbor')).toBe(0)

  renderer.setOptions({ forces: { center: 0.42, repel: 3.6 } })
  expect(state.layout.settings).toMatchObject({
    gravity: 0.0042,
    scalingRatio: 3.6,
    edgeWeightInfluence: 1,
  })
  expect(state.sigma.refresh).toHaveBeenCalled()
})

it('lets neighbors respond while dragging and never lets worker output overwrite the pointer', () => {
  renderer.setData(payload)
  state.sigma.handlers.nodeDragStart({ allDraggedNodes: ['focus'] })
  const layout = state.layout
  expect(layout.running).toBe(true)
  state.sigma.graph.mergeNodeAttributes('focus', { x: 75, y: 25 })
  state.sigma.handlers.nodeDrag({ allDraggedNodes: ['focus'] })
  vi.advanceTimersByTime(16)
  const before = state.sigma.graph.getNodeAttributes('neighbor')
  const previous = { x: before.x, y: before.y }
  state.sigma.graph.updateEachNodeAttributes((key: string, attrs: any) =>
    layout.options.outputReducer(key, { ...attrs, x: attrs.x + 50, y: attrs.y + 50 }),
  )
  expect(state.sigma.graph.getNodeAttributes('focus')).toMatchObject({ x: 75, y: 25 })
  const after = state.sigma.graph.getNodeAttributes('neighbor')
  expect(Math.hypot(after.x - previous.x, after.y - previous.y)).toBeGreaterThan(0)
  expect(Math.hypot(after.x - previous.x, after.y - previous.y)).toBeLessThan(2)
  state.sigma.handlers.nodeDragEnd({ allDraggedNodes: ['focus'] })
  expect(state.layout.running).toBe(true)
  vi.advanceTimersByTime(5000)
  expect(state.layout.running).toBe(false)
  expect(state.sigma.graph.getNodeAttribute('focus', 'fixed')).not.toBe(true)
})

it('keeps world framing and screen sizes stable through simulation and hover', () => {
  renderer.setData(payload)
  vi.advanceTimersByTime(2000)
  const size = display('focus').size
  const frameCalls = state.sigma.setCustomBBox.mock.calls.length
  state.sigma.graph.updateEachNodeAttributes((_key: string, attrs: any) => ({
    ...attrs,
    x: attrs.x * 5,
    y: attrs.y * 5,
  }))
  expect(display('focus').size).toBe(size)
  expect(state.sigma.setCustomBBox).toHaveBeenCalledTimes(frameCalls)
  expect(state.sigma.options.settings.itemSizesReference).toBe('screen')
  expect(state.sigma.options.settings.minEdgeThickness).toBeLessThan(0.8)
})

it('preserves user positions on replay while growing along connected branches', () => {
  renderer.setData(payload)
  state.sigma.graph.mergeNodeAttributes('focus', { x: 13, y: -27 })
  renderer.replay()
  expect(state.sigma.graph.getNodeAttributes('focus')).toMatchObject({ x: 13, y: -27 })
  expect((renderer as any).nodeGrowthTarget.get('focus')).toBe(1)
  vi.advanceTimersByTime(61)
  expect((renderer as any).nodeGrowthTarget.get('neighbor')).toBe(1)
})

it('applies real attraction strength and distance without resetting node coordinates', () => {
  renderer.setData(payload)
  const before = state.sigma.graph
    .nodes()
    .map((key: string) => state.sigma.graph.getNodeAttributes(key).x)
  const original = state.layout
  renderer.setOptions({ forces: { link: 0 } })
  expect(original.kill).toHaveBeenCalled()
  expect(
    state.layout.options.getEdgeWeight('forward', state.sigma.graph.getEdgeAttributes('forward')),
  ).toBe(0)
  renderer.setOptions({ forces: { link: 1, distance: 55 } })
  const normalWeight = state.layout.options.getEdgeWeight(
    'forward',
    state.sigma.graph.getEdgeAttributes('forward'),
  )
  renderer.setOptions({ forces: { distance: 110 } })
  expect(
    state.layout.options.getEdgeWeight('forward', state.sigma.graph.getEdgeAttributes('forward')),
  ).toBeCloseTo(normalWeight / 4)
  expect(
    state.sigma.graph.nodes().map((key: string) => state.sigma.graph.getNodeAttributes(key).x),
  ).toEqual(before)
})

it('does not restart a settled graph on a read-only refresh with the same relationships', () => {
  renderer.setData(payload)
  vi.advanceTimersByTime(6000)
  const layout = state.layout
  const starts = layout.start.mock.calls.length
  renderer.setData(payload)
  expect(state.layout).toBe(layout)
  expect(layout.start).toHaveBeenCalledTimes(starts)
})


it('registers the arrow primitive and switches directed wikilink arrows without affecting taxonomy', () => {
  renderer.setData({
    ...payload,
    edges: [...payload.edges, { id: 'taxonomy', source: 'focus', target: 'other', type: 'taxonomy' }],
  })
  expect(state.sigma.options.primitives.edges).toMatchObject({
    extremities: [{ name: 'arrow' }],
    defaultHead: 'none',
    defaultTail: 'none',
  })
  const edge = (id: string, head: string) => state.sigma.options.edgeReducer(id, {
    opacity: 1, color: '#ccc', size: 1, head,
  })
  expect(edge('forward', 'arrow').head).toBe('none')
  renderer.setOptions({ showArrows: true })
  expect(edge('forward', 'none').head).toBe('arrow')
  expect(edge('back', 'none').head).toBe('arrow')
  expect(edge('taxonomy', 'arrow').head).toBe('none')
  renderer.setOptions({ showArrows: false })
  expect(edge('forward', 'arrow').head).toBe('none')
})
