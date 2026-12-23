import type { NodeDisplayData } from 'sigma/types'

interface LabelHost {
  getDimensions(): { width: number; height: number }
  getNodeDisplayData(key: string): NodeDisplayData | undefined
  framedGraphToViewport(point: { x: number; y: number }): { x: number; y: number }
  scaleSize(size: number): number
  scheduleRender(): unknown
}

const FONT_SIZE = 11
const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const CELL_WIDTH = 96
const CELL_HEIGHT = 32
const LABEL_PADDING = 3
const ENTER_RADIUS = 2.2
const EXIT_RADIUS = 1.6
const FULL_OPACITY_RADIUS = 3.4

interface LabelBox {
  left: number
  right: number
  top: number
  bottom: number
}

function intersects(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

function cellsFor(box: LabelBox, width: number, height: number): string[] {
  const cells: string[] = []
  for (
    let col = Math.floor(Math.max(0, box.left) / CELL_WIDTH);
    col <= Math.floor(Math.min(width, box.right) / CELL_WIDTH);
    col++
  ) {
    for (
      let row = Math.floor(Math.max(0, box.top) / CELL_HEIGHT);
      row <= Math.floor(Math.min(height, box.bottom) / CELL_HEIGHT);
      row++
    ) {
      cells.push(`${col}:${row}`)
    }
  }
  return cells
}

/** Browser-shaped text avoids Sigma 4's single-page SDF atlas limit for CJK titles. */
export class NodeLabelLayer {
  private canvas = document.createElement('canvas')
  private context: CanvasRenderingContext2D | null
  private widths = new Map<string, number>()
  private visible = new Set<string>()

  constructor(
    private host: LabelHost,
    container: HTMLElement,
    private titleForNode: (key: string) => string | null | undefined,
  ) {
    this.canvas.className = 'obsidian-graph-labels'
    this.canvas.setAttribute('aria-hidden', 'true')
    Object.assign(this.canvas.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      display: 'block',
      margin: '0',
      pointerEvents: 'none',
    })
    this.context = this.canvas.getContext('2d')
    container.append(this.canvas)
    document.fonts?.addEventListener('loadingdone', this.onFontsLoaded)
  }

  clearMeasurements(): void {
    this.widths.clear()
  }

  private onFontsLoaded = (): void => {
    this.clearMeasurements()
    this.host.scheduleRender()
  }

  draw(keys: Iterable<string>, priorityKey?: string | null): void {
    const ctx = this.context
    if (!ctx) return
    const { width, height } = this.host.getDimensions()
    const ratio = window.devicePixelRatio || 1
    const pixelWidth = Math.max(0, Math.round(width * ratio))
    const pixelHeight = Math.max(0, Math.round(height * ratio))
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth
      this.canvas.height = pixelHeight
      this.canvas.style.width = `${width}px`
      this.canvas.style.height = `${height}px`
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (!width || !height) {
      this.visible.clear()
      return
    }
    ctx.font = `normal ${FONT_SIZE}px ${FONT_FAMILY}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.globalAlpha = 1

    const labels: { key: string; text: string; data: NodeDisplayData }[] = []
    for (const key of keys) {
      const data = this.host.getNodeDisplayData(key)
      const text = this.titleForNode(key)
      if (text && data && data.visibility !== 'hidden' && data.labelVisibility !== 'hidden') {
        labels.push({ key, text, data })
      }
    }
    labels.sort((a, b) => {
      const priority = Number(b.key === priorityKey) - Number(a.key === priorityKey)
      const related =
        Number(b.data.labelVisibility === 'visible') - Number(a.data.labelVisibility === 'visible')
      const retained = Number(this.visible.has(b.key)) - Number(this.visible.has(a.key))
      return (
        priority || related || retained || b.data.size - a.data.size || a.key.localeCompare(b.key)
      )
    })

    const occupied = new Map<string, LabelBox[]>()
    const nextVisible = new Set<string>()
    for (const { key, data, text } of labels) {
      const radius = this.host.scaleSize(data.size)
      const forced = data.labelVisibility === 'visible' || key === priorityKey
      const minimumRadius = this.visible.has(key) ? EXIT_RADIUS : ENTER_RADIUS
      if (!forced && radius < minimumRadius) continue
      // Display coordinates are already normalized; graphToViewport would normalize twice.
      const { x, y: nodeY } = this.host.framedGraphToViewport(data)
      const y = nodeY + radius + 4
      let textWidth = this.widths.get(text)
      if (textWidth === undefined) {
        textWidth = ctx.measureText(text).width
        this.widths.set(text, textWidth)
      }
      const box: LabelBox = {
        left: x - textWidth / 2 - LABEL_PADDING,
        right: x + textWidth / 2 + LABEL_PADDING,
        top: y - LABEL_PADDING,
        bottom: y + FONT_SIZE + LABEL_PADDING,
      }
      if (box.right < 0 || box.left > width || box.top > height || box.bottom < 0) continue
      const cells = cellsFor(box, width, height)
      // Cells only accelerate lookup; nearby labels in the same cell can still fit.
      if (cells.some((cell) => occupied.get(cell)?.some((other) => intersects(box, other))))
        continue
      for (const cell of cells) {
        const boxes = occupied.get(cell)
        if (boxes) boxes.push(box)
        else occupied.set(cell, [box])
      }
      nextVisible.add(key)
      const zoomOpacity = Math.min(
        1,
        Math.max(0, (radius - EXIT_RADIUS) / (FULL_OPACITY_RADIUS - EXIT_RADIUS)),
      )
      ctx.globalAlpha = forced ? 1 : zoomOpacity * zoomOpacity * (3 - 2 * zoomOpacity)
      ctx.fillStyle = data.labelColor
      ctx.fillText(text, x, y)
    }
    ctx.globalAlpha = 1
    this.visible = nextVisible
  }

  destroy(): void {
    document.fonts?.removeEventListener('loadingdone', this.onFontsLoaded)
    this.widths.clear()
    this.visible.clear()
    this.canvas.remove()
  }
}
