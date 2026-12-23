import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NodeDisplayData } from 'sigma/types'
import { NodeLabelLayer } from '../node-label-layer'

let layer: NodeLabelLayer
let container: HTMLElement
let nodes: Map<string, NodeDisplayData>
const context = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  measureText: vi.fn((text: string) => ({ width: [...text].length * 11 })),
  fillText: vi.fn(),
  font: '',
  textAlign: '',
  textBaseline: '',
  fillStyle: '',
  globalAlpha: 1,
}
const host = {
  getDimensions: () => ({ width: 800, height: 400 }),
  getNodeDisplayData: (key: string) => nodes.get(key),
  framedGraphToViewport: vi.fn((data: { x: number; y: number }) => ({
    x: data.x * 800,
    y: data.y * 400,
  })),
  scaleSize: vi.fn((size = 1) => size),
  scheduleRender: vi.fn(),
}
const fonts = new EventTarget()
const fontsDescriptor = Object.getOwnPropertyDescriptor(document, 'fonts')
function node(label: string, overrides: Partial<NodeDisplayData> = {}): NodeDisplayData {
  return {
    x: 0.5,
    y: 0.5,
    label,
    size: 4,
    color: '#666',
    labelColor: 'rgba(48, 48, 48, 0.5)',
    opacity: 1,
    visibility: 'visible',
    labelVisibility: 'auto',
    highlighted: false,
    zIndex: 0,
    depth: 'nodes',
    labelDepth: 'nodes',
    ...overrides,
  }
}
beforeEach(() => {
  vi.clearAllMocks()
  host.scaleSize.mockImplementation((size = 1) => size)
  nodes = new Map()
  container = document.createElement('div')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  )
  vi.stubGlobal('devicePixelRatio', 2)
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  layer = new NodeLabelLayer(host, container, (key) => nodes.get(key)?.label)
})
afterEach(() => {
  layer.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (fontsDescriptor) Object.defineProperty(document, 'fonts', fontsDescriptor)
  else Reflect.deleteProperty(document, 'fonts')
})

it('draws entire mixed-language titles without stripping letters, punctuation or supplementary characters', () => {
  const text = '基础语法：CPU / C++ — A&B「变量」𠮷🙂'
  nodes.set('post', node(text))
  layer.draw(nodes.keys())
  expect(context.fillText).toHaveBeenCalledExactlyOnceWith(text, 400, 208)
  expect(host.framedGraphToViewport).toHaveBeenCalledWith(nodes.get('post'))
  expect(context.fillStyle).toBe('rgba(48, 48, 48, 0.5)')
  expect(context.textAlign).toBe('center')
  const canvas = container.querySelector('canvas')!
  expect([canvas.width, canvas.height]).toEqual([1600, 800])
  expect(canvas.style.pointerEvents).toBe('none')
  expect(canvas.style.left).toBe('0px')
  expect(context.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0)
})

it('handles more distinct CJK glyphs than a single SDF atlas page', () => {
  const text = Array.from({ length: 1000 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('')
  nodes.set('many-glyphs', node(text, { labelVisibility: 'visible' }))
  layer.draw(nodes.keys())
  expect(context.fillText).toHaveBeenCalledWith(text, 400, 208)
})

it('prioritizes the hovered title even over a larger related label, and avoids overlapping text', () => {
  nodes.set('normal', node('普通标题', { size: 8 }))
  nodes.set('focus', node('悬浮标题', { labelVisibility: 'visible', size: 1 }))
  nodes.set('neighbor', node('关联标题', { labelVisibility: 'visible', size: 8 }))
  nodes.set('separate', node('独立邻居', { labelVisibility: 'visible', x: 0.8 }))
  layer.draw(nodes.keys(), 'focus')
  expect(context.fillText.mock.calls.map(([text]) => text)).toEqual(['悬浮标题', '独立邻居'])
})

it('allows labels that share a spatial cell when their measured rectangles do not overlap', () => {
  nodes.set('left', node('A'))
  nodes.set('right', node('B', { x: 0.55 }))
  layer.draw(nodes.keys())
  expect(context.fillText.mock.calls.map(([text]) => text)).toEqual(['A', 'B'])
})

it('keeps the same automatic title visible across small force-layout size changes', () => {
  nodes.set('first', node('标题甲', { size: 4.1 }))
  nodes.set('second', node('标题乙', { size: 4 }))
  layer.draw(nodes.keys())
  expect(context.fillText.mock.calls.map(([text]) => text)).toEqual(['标题甲'])
  context.fillText.mockClear()
  nodes.get('second')!.size = 4.2
  layer.draw(nodes.keys())
  expect(context.fillText.mock.calls.map(([text]) => text)).toEqual(['标题甲'])
})

it('gradually fades small labels on zoom-out and uses hysteresis at the visibility threshold', () => {
  const alphas: number[] = []
  context.fillText.mockImplementation(() => {
    alphas.push(context.globalAlpha)
  })
  nodes.set('post', node('标题'))
  host.scaleSize.mockReturnValue(1.9)
  layer.draw(nodes.keys())
  expect(context.fillText).not.toHaveBeenCalled()
  host.scaleSize.mockReturnValue(3.4)
  layer.draw(nodes.keys())
  host.scaleSize.mockReturnValue(2.6)
  layer.draw(nodes.keys())
  host.scaleSize.mockReturnValue(1.9)
  layer.draw(nodes.keys())
  expect(context.fillText).toHaveBeenCalledTimes(3)
  expect(alphas[0]).toBe(1)
  expect(alphas[1]).toBeLessThan(alphas[0]!)
  expect(alphas[2]).toBeGreaterThan(0)
  expect(alphas[2]).toBeLessThan(alphas[1]!)
  expect(context.globalAlpha).toBe(1)
  host.scaleSize.mockReturnValue(1.4)
  layer.draw(nodes.keys())
  expect(context.fillText).toHaveBeenCalledTimes(3)
  context.fillText.mockReset()
})

it('skips hidden, growing, offscreen, tiny and empty labels', () => {
  nodes.set('hidden', node('hidden', { visibility: 'hidden' }))
  nodes.set('growing', node('growing', { labelVisibility: 'hidden' }))
  nodes.set('outside', node('outside', { x: -2 }))
  nodes.set('tiny', node('tiny', { size: 1 }))
  nodes.set('empty', node(''))
  layer.draw(nodes.keys())
  expect(context.fillText).not.toHaveBeenCalled()
})

it('redraws positions, colors and pixel density from current display state', () => {
  nodes.set('post', node('标题'))
  layer.draw(nodes.keys())
  nodes.set('post', node('标题', { x: 0.25, y: 0.25, labelColor: '#fff' }))
  vi.stubGlobal('devicePixelRatio', 1)
  layer.draw(nodes.keys())
  expect(context.fillText).toHaveBeenLastCalledWith('标题', 200, 108)
  expect(context.fillStyle).toBe('#fff')
  expect(container.querySelector('canvas')!.width).toBe(800)
  expect(context.measureText).toHaveBeenCalledTimes(1)
})

it('invalidates cached measurements after font loading and removes observers on destroy', () => {
  nodes.set('post', node('标题'))
  layer.draw(nodes.keys())
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(host.scheduleRender).toHaveBeenCalledTimes(1)
  layer.draw(nodes.keys())
  expect(context.measureText).toHaveBeenCalledTimes(2)
  layer.destroy()
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(host.scheduleRender).toHaveBeenCalledTimes(1)
  expect(container.querySelector('canvas')).toBeNull()
})
