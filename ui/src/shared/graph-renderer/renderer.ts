/**
 * Obsidian-style relationship graph renderer built on sigma.js (WebGL) +
 * graphology + ForceAtlas2. Inspired by the documented Obsidian graph view,
 * not its private implementation. Shared by the Console and theme-side
 * <obsidian-graph> component.
 */
import Graph from 'graphology'
import Sigma from 'sigma'
import { DEFAULT_PRIMITIVES } from 'sigma/primitives'
import { extremityArrow } from 'sigma/rendering'
import FA2LayoutSupervisor from 'graphology-layout-forceatlas2/worker'
import type { Attributes } from 'graphology-types'
import type { EdgeDisplayData, NodeDisplayData } from 'sigma/types'
import { DEFAULT_STYLES } from 'sigma/types'
import {
  FALLBACK_PALETTE,
  OBSIDIAN_LIGHT_THEME,
  OBSIDIAN_THEME,
  type ObsidianTheme,
} from './obsidian-theme'
import type { EdgeType, GraphEdge, GraphNode, GraphPayload, NodeType } from './types'
import { NodeLabelLayer } from './node-label-layer'

import {
  DEFAULT_FORCES,
  buildGrowthOrder,
  edgeWeight,
  initialDiskPosition,
  layoutRadius,
  layoutSettings,
  type RendererForces,
} from './force-model'
import { LayoutMotion } from './layout-motion'
export type { RendererForces } from './force-model'

export interface RendererOptions {
  dark: boolean
  showLabels: boolean
  showArrows: boolean
  showBroken: boolean
  showTaxonomy: boolean
  showCategories: boolean
  showTags: boolean
  showGroups: boolean
  theme?: Partial<ObsidianTheme>
  /** Global label opacity (0 - 1), like Obsidian's text fade slider. */
  textFade: number
  /** Node radius multiplier (0.5 - 2). */
  nodeSize: number
  /** Edge thickness multiplier (0.5 - 2.5). */
  lineThickness: number
  forces: RendererForces
  onSelect: (node: GraphNode | null) => void
  onViewportChange?: (transform: { x: number; y: number; k: number }) => void
}

/** Patch type accepting partial forces for constructor/setData/setOptions. */
export type RendererOptionsInput = Partial<Omit<RendererOptions, 'forces'>> & {
  forces?: Partial<RendererForces>
}

const SETTLE_MS = 5500
const RESETTLE_MS = 3200

interface NodeAttrs extends Attributes {
  x: number
  y: number
  label: string
  baseColor: string
  baseSize: number
  nodeType: NodeType
  broken: boolean
  ref: GraphNode
}

interface EdgeAttrs extends Attributes {
  edgeType: EdgeType
  parallelCount: number
}

type GraphT = Graph<NodeAttrs, EdgeAttrs>

function nodeRadius(node: GraphNode): number {
  if (node.broken) return 2.2
  return 2.6 + Math.min(5, Math.sqrt(Math.max(0, node.degree)) * 0.85)
}

function hexToRgb(color: string): { r: number; g: number; b: number } | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim())
  if (hex && hex[1]) {
    let h = hex[1]
    if (h.length === 3) {
      h = h
        .split('')
        .map((c) => c + c)
        .join('')
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    }
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(color.trim())
  if (rgb && rgb[1] && rgb[2] && rgb[3]) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) }
  }
  return null
}

function withAlpha(color: string, alpha: number): string {
  const rgb = hexToRgb(color)
  if (!rgb) {
    return color
  }
  const a = Math.min(1, Math.max(0, alpha))
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`
}

export class GraphRenderer {
  private container: HTMLElement

  private opts: RendererOptions

  private theme: ObsidianTheme

  private graph: GraphT

  private sigma: Sigma<NodeAttrs, EdgeAttrs>

  private labels: NodeLabelLayer

  private layout: FA2LayoutSupervisor<NodeAttrs, EdgeAttrs> | null = null

  private settleTimer: ReturnType<typeof setTimeout> | null = null

  private growthTimer: ReturnType<typeof setTimeout> | null = null

  private growthQueue: string[] = []

  private motion = new LayoutMotion()

  private inLayoutBatch = false

  private frameHandle: number | null = null

  private destroyed = false

  private hoverKey: string | null = null

  private selectedKey: string | null = null

  private highlightKeyword = ''

  private focusNeighbors = new Set<string>()

  private nodeDim = new Map<string, number>()

  private nodeDimTarget = new Map<string, number>()

  private nodeScale = new Map<string, number>()

  private nodeScaleTarget = new Map<string, number>()

  private nodeGrowth = new Map<string, number>()

  private nodeGrowthTarget = new Map<string, number>()

  private edgeDim = new Map<string, number>()

  private edgeDimTarget = new Map<string, number>()

  private edgeActive = new Map<string, number>()

  private edgeActiveTarget = new Map<string, number>()

  private edgeGrowth = new Map<string, number>()

  private edgeGrowthTarget = new Map<string, number>()

  private resizeObserver: ResizeObserver | null = null

  constructor(container: HTMLElement, options: RendererOptionsInput = {}) {
    this.container = container
    this.opts = {
      dark: false,
      showLabels: true,
      showArrows: false,
      showBroken: true,
      showTaxonomy: true,
      showCategories: true,
      showTags: true,
      showGroups: false,
      textFade: 1,
      nodeSize: 1,
      lineThickness: 1,
      onSelect: () => {},
      ...options,
      forces: { ...DEFAULT_FORCES, ...(options.forces ?? {}) },
    }
    this.theme = { ...(this.opts.dark ? OBSIDIAN_THEME : OBSIDIAN_LIGHT_THEME), ...this.opts.theme }
    this.container.style.background = this.theme.background

    this.graph = new Graph<NodeAttrs, EdgeAttrs>({
      multi: true,
      allowSelfLoops: false,
      type: 'directed',
    })
    this.graph.on('eachNodeAttributesUpdated', () => {
      if (!this.inLayoutBatch) return
      const now = performance.now()
      this.motion.endBatch(now)
      this.inLayoutBatch = false
      if (this.motion.isSettled(now)) this.layout?.stop()
    })

    this.sigma = new Sigma(this.graph, this.container, {
      styles: {
        nodes: {
          ...DEFAULT_STYLES.nodes,
          // Sigma's hover backdrop is separate from the label background.
          backdropVisibility: 'hidden',
          backdropColor: 'transparent',
          backdropShadowColor: 'transparent',
          backdropShadowBlur: 0,
          backdropPadding: 0,
          labelBackgroundColor: 'transparent',
          labelBackgroundPadding: 0,
        },
      },
      primitives: {
        ...DEFAULT_PRIMITIVES,
        edges: {
          ...DEFAULT_PRIMITIVES.edges,
          extremities: [extremityArrow()],
          defaultHead: 'none',
          defaultTail: 'none',
        },
        nodes: {
          ...DEFAULT_PRIMITIVES.nodes,

          label: {
            margin: 4,
            font: {
              family:
                '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
              size: 11,
            },
          },
        },
      },
      settings: {
        // Native SDF labels only sample the first atlas page; large mixed-language
        // graphs can therefore show fragments of unrelated letters and punctuation.
        renderLabels: false,
        renderEdgeLabels: false,
        enableEdgeEvents: false,
        enableNodeDrag: true,
        hideEdgesOnMove: false,
        hideLabelsOnMove: false,
        labelDensity: 0.7,
        labelGridCellSize: 90,
        labelRenderedSizeThreshold: 2,
        stagePadding: 32,
        itemSizesReference: 'screen',
        minEdgeThickness: 0.4,
        minCameraRatio: 0.08,
        maxCameraRatio: 10,
        // The host can transiently be 0-sized (theme layout settling); never
        // throw — the ResizeObserver below restores the real size.
        allowInvalidContainer: true,
      },
      nodeReducer: (key, data) => this.reduceNode(key, data),
      edgeReducer: (key, data) => this.reduceEdge(key, data),
    })

    // Sigma leaves absolute layers at their CSS static position. In centered
    // article content an inline canvas starts halfway across the stage and is
    // clipped by its parent. Anchor both drawing and picking to the same origin.
    for (const layer of this.container.querySelectorAll<HTMLElement>(
      ':scope > canvas, :scope > .sigma-mouse',
    )) {
      layer.style.left = '0'
      layer.style.top = '0'
      layer.style.margin = '0'
      layer.style.display = 'block'
    }

    this.labels = new NodeLabelLayer(this.sigma, this.container, (key) =>
      this.graph.getNodeAttribute(key, 'label'),
    )
    this.sigma.on('afterRender', () => this.labels.draw(this.graph.nodes(), this.focusKey()))

    this.sigma.on('enterNode', ({ node }) => this.setFocus(node))
    this.sigma.on('leaveNode', () => {
      if (!this.motion.dragging) this.setFocus(null)
    })
    this.sigma.on('clickNode', ({ node }) => {
      this.selectedKey = node
      this.opts.onSelect(this.graph.getNodeAttribute(node, 'ref') ?? null)
      this.setFocus(this.hoverKey)
    })
    this.sigma.on('clickStage', () => {
      this.selectedKey = null
      this.opts.onSelect(null)
      this.setFocus(null)
    })
    this.sigma.on('nodeDragStart', ({ node, allDraggedNodes }) => {
      if (this.settleTimer) clearTimeout(this.settleTimer)
      this.settleTimer = null
      this.syncMotionPositions()
      for (const key of allDraggedNodes) {
        if (this.graph.hasNode(key)) this.motion.pin(key, this.graph.getNodeAttributes(key))
      }
      this.setFocus(node ?? allDraggedNodes[0] ?? null)
      this.restartLayout(RESETTLE_MS)
    })
    this.sigma.on('nodeDrag', ({ allDraggedNodes }) => {
      for (const key of allDraggedNodes) {
        if (this.graph.hasNode(key)) this.motion.pin(key, this.graph.getNodeAttributes(key))
      }
    })
    this.sigma.on('nodeDragEnd', ({ allDraggedNodes }) => {
      for (const key of allDraggedNodes) this.motion.unpin(key)
      this.motion.reheat(RESETTLE_MS, performance.now())
      this.scheduleSettle(RESETTLE_MS)
      this.setFocus(null)
    })

    this.container.tabIndex = 0
    this.container.setAttribute('aria-label', '关系图谱；加减键缩放，方向键平移')
    this.container.addEventListener('keydown', this.onKeyDown)

    // Keep the WebGL canvas in sync when the container is resized
    // (e.g. the editor embed's drag-to-resize handles, or a theme layout that
    // starts 0-sized and settles later). Force the resize: sigma caches its
    // own dimensions and would otherwise skip transitions it never measured.
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) {
          return
        }
        this.sigma.resize(true)
        this.sigma.refresh()
      })
      this.resizeObserver.observe(this.container)
    }
    // Reconcile once after the current layout pass: the constructor may run
    // before the container has its final size.
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => {
        if (this.destroyed) {
          return
        }
        this.sigma.resize(true)
        this.sigma.refresh()
      })
    }
  }

  setData(payload: GraphPayload, partialOpts: RendererOptionsInput = {}): void {
    if (this.destroyed) {
      return
    }
    this.labels.clearMeasurements()
    const previousForces = this.opts.forces
    this.opts = {
      ...this.opts,
      ...partialOpts,
      forces: { ...this.opts.forces, ...(partialOpts.forces ?? {}) },
    }
    this.theme = { ...(this.opts.dark ? OBSIDIAN_THEME : OBSIDIAN_LIGHT_THEME), ...this.opts.theme }
    this.container.style.background = this.theme.background

    const nodes: GraphNode[] = payload.nodes.filter(
      (node) =>
        (node.type !== 'category' || this.opts.showCategories) &&
        (node.type !== 'tag' || this.opts.showTags),
    )
    if (this.opts.showBroken) {
      nodes.push(...payload.brokenNodes)
    }
    const edges: GraphEdge[] = [...payload.edges]
    if (this.opts.showBroken) {
      edges.push(...payload.brokenEdges)
    }
    const visibleEdges = this.opts.showTaxonomy
      ? edges
      : edges.filter((edge) => edge.type === 'wikilink')

    const nodeIds = new Set(nodes.map((node) => node.id))
    const initialPositions = new Map(
      [...nodes]
        .sort((left, right) => right.degree - left.degree || left.id.localeCompare(right.id))
        .map((node, index) => [node.id, initialDiskPosition(index, nodes.length)]),
    )
    const seenPairs = new Set<string>()
    const edgesById = new Map<string, GraphEdge>()
    for (const edge of visibleEdges) {
      if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target) || edge.source === edge.target) {
        continue
      }
      const pair = JSON.stringify([edge.type, edge.source, edge.target])
      if (seenPairs.has(pair)) {
        continue
      }
      seenPairs.add(pair)
      edgesById.set(edge.id, edge)
    }

    const topologyChanged =
      this.graph.order !== nodeIds.size ||
      this.graph.size !== edgesById.size ||
      [...nodeIds].some((key) => !this.graph.hasNode(key)) ||
      [...edgesById].some(
        ([key, edge]) =>
          !this.graph.hasEdge(key) ||
          this.graph.source(key) !== edge.source ||
          this.graph.target(key) !== edge.target ||
          this.graph.getEdgeAttribute(key, 'edgeType') !== edge.type,
      )
    const forcesChanged = Object.keys(DEFAULT_FORCES).some(
      (key) =>
        previousForces[key as keyof RendererForces] !==
        this.opts.forces[key as keyof RendererForces],
    )
    if (topologyChanged) {
      // Kill before modifying topology so the old supervisor cannot queue a respawn.
      this.layout?.kill()
      this.layout = null
      if (this.settleTimer) clearTimeout(this.settleTimer)
      this.settleTimer = null
    }
    const pairCounts = new Map<string, number>()
    const pairKey = (source: string, target: string) => JSON.stringify([source, target].sort())
    for (const edge of edgesById.values()) {
      const key = pairKey(edge.source, edge.target)
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1)
    }

    // Drop nodes that left the payload; surviving nodes keep their positions.
    const toDrop: string[] = []
    this.graph.forEachNode((key) => {
      if (!nodeIds.has(key)) {
        toDrop.push(key)
      }
    })
    for (const key of toDrop) {
      this.graph.dropNode(key)
    }
    for (const edgeKey of [...this.graph.edges()]) {
      const edge = edgesById.get(edgeKey)
      if (
        !edge ||
        this.graph.source(edgeKey) !== edge.source ||
        this.graph.target(edgeKey) !== edge.target
      ) {
        this.graph.dropEdge(edgeKey)
      }
    }

    const addedNodes: string[] = []
    for (const [index, node] of nodes.entries()) {
      const attrs = {
        label: node.title,
        baseColor: node.color || '',
        baseSize: nodeRadius(node),
        // Physical collision radius is independent of the user-facing circle size.
        size: 1,
        nodeType: node.type,
        broken: !!node.broken,
        ref: node,
      }
      if (this.graph.hasNode(node.id)) {
        this.graph.mergeNodeAttributes(node.id, attrs)
      } else {
        const point = initialPositions.get(node.id) ?? initialDiskPosition(index, nodes.length)
        this.graph.addNode(node.id, {
          ...attrs,
          ...point,
        })
        this.nodeGrowth.set(node.id, 0)
        this.nodeGrowthTarget.set(node.id, 0)
        addedNodes.push(node.id)
      }
    }
    for (const [id, edge] of edgesById) {
      const attrs: EdgeAttrs = {
        edgeType: edge.type,
        parallelCount: pairCounts.get(pairKey(edge.source, edge.target)) ?? 1,
      }
      if (!this.graph.hasEdge(id)) {
        this.graph.addEdgeWithKey(id, edge.source, edge.target, attrs)
        this.edgeGrowth.set(id, 0)
        this.edgeGrowthTarget.set(id, 0)
      } else {
        this.graph.mergeEdgeAttributes(id, attrs)
      }
    }

    if (this.selectedKey && !nodeIds.has(this.selectedKey)) this.selectedKey = null
    if (this.hoverKey && !nodeIds.has(this.hoverKey)) this.hoverKey = null
    for (const map of [
      this.nodeDim,
      this.nodeDimTarget,
      this.nodeScale,
      this.nodeScaleTarget,
      this.nodeGrowth,
      this.nodeGrowthTarget,
    ]) {
      for (const key of map.keys()) if (!nodeIds.has(key)) map.delete(key)
    }
    for (const map of [
      this.edgeDim,
      this.edgeDimTarget,
      this.edgeActive,
      this.edgeActiveTarget,
      this.edgeGrowth,
      this.edgeGrowthTarget,
    ]) {
      for (const key of map.keys()) if (!edgesById.has(key)) map.delete(key)
    }
    this.growthQueue = this.growthQueue.filter((key) => nodeIds.has(key))
    this.setFocus(this.hoverKey)
    this.revealEligibleEdges()
    this.enqueueGrowth(addedNodes)
    if (topologyChanged) {
      this.syncMotionPositions()
      this.fitLayoutFrame(true)
      this.restartLayout(SETTLE_MS)
    } else if (forcesChanged) {
      this.restartLayout(RESETTLE_MS)
    }
    this.sigma.refresh()
  }

  /**
   * Update display-only options (theme, labels, appearance, forces) without
   * rebuilding the graph; live force updates keep the layout organic.
   */
  setOptions(partialOpts: RendererOptionsInput = {}): void {
    const forceKeys: (keyof RendererForces)[] = ['center', 'repel', 'link', 'distance']
    const forcesChanged = forceKeys.some(
      (key) =>
        partialOpts.forces?.[key] !== undefined &&
        partialOpts.forces[key] !== this.opts.forces[key],
    )
    this.opts = {
      ...this.opts,
      ...partialOpts,
      forces: { ...this.opts.forces, ...(partialOpts.forces ?? {}) },
    }
    this.theme = { ...(this.opts.dark ? OBSIDIAN_THEME : OBSIDIAN_LIGHT_THEME), ...this.opts.theme }
    this.container.style.background = this.theme.background
    if (forcesChanged) {
      this.restartLayout(RESETTLE_MS)
    }
    this.sigma.refresh()
  }

  setHighlight(keyword: string): void {
    this.highlightKeyword = (keyword ?? '').trim().toLowerCase()
    this.sigma.scheduleRefresh()
  }

  setSelected(id: string | null): void {
    this.selectedKey = id
    this.setFocus(this.hoverKey)
  }

  zoomBy(factor: number): void {
    const camera = this.sigma.getCamera()
    void camera.animate({ ratio: camera.getBoundedRatio(camera.ratio / factor) }, { duration: 160 })
  }

  resetViewport(): void {
    this.fitLayoutFrame(false)
    void this.sigma.getCamera().reset({ duration: 300 })
  }

  /** Replay the disk layout with a staggered node reveal. */
  replay(): void {
    if (this.destroyed || this.graph.order === 0) {
      return
    }
    const nodes = buildGrowthOrder(
      this.graph.nodes(),
      (key) => this.graph.neighbors(key),
      (key) => this.graph.degree(key),
    )
    this.clearGrowthTimer()
    this.growthQueue = []
    for (const key of nodes) {
      this.nodeGrowth.set(key, 0)
      this.nodeGrowthTarget.set(key, 0)
      this.growthQueue.push(key)
    }
    this.graph.forEachEdge((key) => {
      this.edgeGrowth.set(key, 0)
      this.edgeGrowthTarget.set(key, 0)
    })
    this.revealNextNode()
    this.syncMotionPositions()
    this.restartLayout(SETTLE_MS)
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.target !== this.container) return
    if (event.key === '+' || event.key === '=') this.zoomBy(1.25)
    else if (event.key === '-') this.zoomBy(0.8)
    else if (event.key.startsWith('Arrow')) {
      const camera = this.sigma.getCamera()
      const step = camera.ratio * (event.shiftKey ? 0.12 : 0.04)
      void camera.animate(
        {
          x: camera.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0),
          y: camera.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0),
        },
        { duration: 100 },
      )
    } else return
    event.preventDefault()
  }

  destroy(): void {
    this.destroyed = true
    this.container.removeEventListener('keydown', this.onKeyDown)
    if (this.settleTimer) {
      clearTimeout(this.settleTimer)
      this.settleTimer = null
    }
    this.clearGrowthTimer()
    if (this.frameHandle !== null) {
      cancelAnimationFrame(this.frameHandle)
      this.frameHandle = null
    }
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.labels.destroy()
    this.layout?.kill()
    this.layout = null
    this.sigma.kill()
  }

  // ---------------------------------------------------------------------------
  // ForceAtlas2 layout
  // ---------------------------------------------------------------------------

  private syncMotionPositions(): void {
    this.motion.reset(
      this.graph.nodes().map((key) => [key, this.graph.getNodeAttributes(key)] as const),
    )
  }

  /** Freeze the world extent during simulation/drag, so physics never zooms the camera. */
  private fitLayoutFrame(intro: boolean): void {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity
    this.graph.forEachNode((_key, { x, y }) => {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    })
    const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0
    const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 0
    const half =
      Math.max(
        24,
        (maxX - minX) / 2 || 0,
        (maxY - minY) / 2 || 0,
        intro ? layoutRadius(this.graph.order) : 0,
      ) * 1.15
    this.sigma.setCustomBBox({ x: [cx - half, cx + half], y: [cy - half, cy + half] })
    this.sigma.refresh()
  }

  private restartLayout(duration: number): void {
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.settleTimer = null
    this.layout?.kill()
    this.layout = null
    this.inLayoutBatch = false
    if (this.graph.order < 2 || this.destroyed) return
    this.motion.reheat(duration, performance.now())
    this.layout = new FA2LayoutSupervisor<NodeAttrs, EdgeAttrs>(this.graph, {
      settings: layoutSettings(this.opts.forces, this.graph.order),
      getEdgeWeight: (_edge, attrs) =>
        edgeWeight(this.opts.forces, attrs.edgeType, attrs.parallelCount),
      outputReducer: (key: string, attrs: NodeAttrs) => {
        if (!this.inLayoutBatch) {
          this.motion.beginBatch(performance.now(), this.opts.forces.distance)
          this.inLayoutBatch = true
        }
        return { ...attrs, ...this.motion.accept(key, attrs) }
      },
    })
    this.layout.start()
    this.scheduleSettle(duration)
  }

  private scheduleSettle(ms: number): void {
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      if (this.motion.dragging) return
      this.layout?.stop()
    }, ms)
  }

  private enqueueGrowth(nodes: string[]): void {
    if (nodes.length === 0) return
    const pending = new Set([...this.growthQueue, ...nodes])
    this.growthQueue = buildGrowthOrder(
      this.graph.nodes(),
      (key) => this.graph.neighbors(key),
      (key) => this.graph.degree(key),
    ).filter((key) => pending.has(key))
    if (!this.growthTimer) this.revealNextNode()
  }

  private revealNextNode(): void {
    const key = this.growthQueue.shift()
    if (!key || !this.graph.hasNode(key)) {
      if (this.growthQueue.length > 0) this.revealNextNode()
      return
    }
    this.nodeGrowthTarget.set(key, 1)
    for (const edge of this.graph.edges(key)) {
      const [source, target] = this.graph.extremities(edge)
      const other = source === key ? target : source
      if ((this.nodeGrowthTarget.get(other) ?? 0) === 1) {
        this.edgeGrowthTarget.set(edge, 1)
      }
    }
    this.scheduleFrame()
    if (this.growthQueue.length > 0) {
      const step = Math.max(8, Math.min(60, 2400 / this.graph.order))
      this.growthTimer = setTimeout(() => {
        this.growthTimer = null
        this.revealNextNode()
      }, step)
    }
  }

  private revealEligibleEdges(): void {
    this.graph.forEachEdge((key, _attrs, source, target) => {
      if (
        (this.nodeGrowthTarget.get(source) ?? 0) === 1 &&
        (this.nodeGrowthTarget.get(target) ?? 0) === 1
      ) {
        this.edgeGrowthTarget.set(key, 1)
      }
    })
  }

  private clearGrowthTimer(): void {
    if (this.growthTimer) {
      clearTimeout(this.growthTimer)
      this.growthTimer = null
    }
  }

  // ---------------------------------------------------------------------------
  // Hover / focus highlight with soft tweens
  // ---------------------------------------------------------------------------

  private focusKey(): string | null {
    return this.hoverKey ?? this.selectedKey
  }

  private setFocus(key: string | null): void {
    this.hoverKey = key
    const focus = this.focusKey()
    this.focusNeighbors = new Set<string>()
    if (focus && this.graph.hasNode(focus)) {
      for (const neighbor of this.graph.neighbors(focus)) {
        this.focusNeighbors.add(neighbor)
      }
    }
    this.graph.forEachNode((key2) => {
      const related = !focus || key2 === focus || this.focusNeighbors.has(key2)
      this.nodeDimTarget.set(key2, related ? 0 : 1)
      this.nodeScaleTarget.set(key2, key2 === focus ? 1.12 : 1)
    })
    this.graph.forEachEdge((key2, _attrs, source, target) => {
      const connected = !!focus && (source === focus || target === focus)
      this.edgeDimTarget.set(key2, !focus || connected ? 0 : 1)
      this.edgeActiveTarget.set(key2, connected ? 1 : 0)
    })
    this.scheduleFrame()
  }

  private scheduleFrame(): void {
    if (this.frameHandle === null && !this.destroyed) {
      this.frameHandle = requestAnimationFrame(this.stepFrame)
    }
  }

  private stepFrame = (): void => {
    this.frameHandle = null
    let animating = false
    animating = this.tween(this.nodeDim, this.nodeDimTarget, 0.16) || animating
    animating = this.tween(this.nodeScale, this.nodeScaleTarget, 0.16) || animating
    animating = this.tween(this.nodeGrowth, this.nodeGrowthTarget, 0.2) || animating
    animating = this.tween(this.edgeDim, this.edgeDimTarget, 0.16) || animating
    animating = this.tween(this.edgeActive, this.edgeActiveTarget, 0.16) || animating
    animating = this.tween(this.edgeGrowth, this.edgeGrowthTarget, 0.22) || animating
    this.sigma.refresh()
    if (animating) {
      this.scheduleFrame()
    }
  }

  private tween(current: Map<string, number>, targets: Map<string, number>, ease: number): boolean {
    let animating = false
    for (const [key, target] of targets) {
      const value = current.get(key) ?? 0
      const next = value + (target - value) * ease
      if (Math.abs(next - target) > 0.004) {
        current.set(key, next)
        animating = true
      } else if (value !== target) {
        current.set(key, target)
      }
    }
    return animating
  }

  // ---------------------------------------------------------------------------
  // Reducers: translate tween state + options into per-frame display data
  // ---------------------------------------------------------------------------

  private reduceNode(key: string, data: NodeDisplayData): Partial<NodeDisplayData> {
    const attrs = this.graph.getNodeAttributes(key)
    const theme = this.theme
    const focus = this.focusKey()
    const dim = this.nodeDim.get(key) ?? 0
    const scale = this.nodeScale.get(key) ?? 1
    const growth = this.nodeGrowth.get(key) ?? 0
    const out: Partial<NodeDisplayData> = {}

    // Disabling renderLabels alone still pre-generates the native glyph atlas.
    // Keep titles in graph attributes, not Sigma's GPU label data.
    out.label = null

    out.size = attrs.baseSize * this.opts.nodeSize * scale * growth

    let color = attrs.broken
      ? theme.brokenColor
      : this.opts.showGroups && attrs.baseColor
        ? attrs.baseColor
        : theme.node
    if (key === focus || key === this.selectedKey) {
      color = theme.focusNode
    } else if (this.highlightKeyword && attrs.label.toLowerCase().includes(this.highlightKeyword)) {
      color = theme.highlightRing
    }
    if (color !== data.color) {
      out.color = color
    }

    const opacity = (1 - dim * (1 - theme.dimmedOpacity)) * growth
    if (data.opacity === undefined || Math.abs(opacity - data.opacity) > 0.001) {
      out.opacity = opacity
    }

    const related = !!focus && (key === focus || this.focusNeighbors.has(key))
    const labelAlpha = this.opts.textFade * (1 - dim * (1 - theme.dimmedLabelOpacity))
    out.labelColor = withAlpha(related ? theme.focusLabel : theme.label, labelAlpha)
    // Plain text right under the node, no card/background styling; the
    // focused node's title is always shown on hover.
    out.labelPosition = 'below'
    out.labelBackgroundColor = 'transparent'
    out.labelBackgroundPadding = 0
    out.labelVisibility =
      growth < 0.98
        ? 'hidden'
        : key === focus || key === this.selectedKey
          ? 'visible'
          : !this.opts.showLabels
            ? 'hidden'
            : related
              ? 'visible'
              : 'auto'

    return out
  }

  private reduceEdge(key: string, data: EdgeDisplayData): Partial<EdgeDisplayData> {
    const attrs = this.graph.getEdgeAttributes(key)
    const theme = this.theme
    const isTaxonomy = attrs.edgeType === 'taxonomy'
    const dim = this.edgeDim.get(key) ?? 0
    const active = this.edgeActive.get(key) ?? 0
    const growth = this.edgeGrowth.get(key) ?? 0
    const out: Partial<EdgeDisplayData> = {}

    const baseOpacity = isTaxonomy ? theme.edgeTaxonomyOpacity : theme.edgeOpacity
    const opacity = (baseOpacity * (1 - dim * (1 - theme.dimmedOpacity)) + active * 0.35) * growth
    if (data.opacity === undefined || Math.abs(opacity - data.opacity) > 0.001) {
      out.opacity = Math.min(1, opacity)
    }

    const color = active > 0.4 ? theme.focusNode : isTaxonomy ? theme.edgeTaxonomy : theme.edge
    if (color !== data.color) {
      out.color = color
    }

    const size = (isTaxonomy ? 0.5 : 0.8) * this.opts.lineThickness * (1 + active * 0.15) * growth
    if (Math.abs(size - data.size) > 0.001) {
      out.size = size
    }

    const head = this.opts.showArrows && !isTaxonomy ? 'arrow' : 'none'
    if (head !== data.head) {
      out.head = head
    }

    return out
  }
}

export { FALLBACK_PALETTE }
