import type { ForceAtlas2Settings } from 'graphology-layout-forceatlas2'
import type { EdgeType } from './types'

export interface RendererForces {
  center: number
  repel: number
  link: number
  distance: number
}

export const DEFAULT_FORCES: RendererForces = {
  center: 0.15,
  repel: 2.2,
  link: 1,
  distance: 55,
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const BASE_EDGE_WEIGHT = 0.004

function bounded(value: number, fallback: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback))
}

/** Radial centering keeps disconnected components within the same loose circular cloud. */
export function layoutSettings(forces: RendererForces, order: number): ForceAtlas2Settings {
  return {
    // The collision branch also avoids FA2's recursive convergence dropping to
    // zero on small graphs with deliberately light spring weights.
    adjustSizes: true,
    barnesHutOptimize: order > 60,
    barnesHutTheta: 0.6,
    edgeWeightInfluence: 1,
    gravity: bounded(forces.center, DEFAULT_FORCES.center, 0, 1) * 0.01,
    linLogMode: false,
    outboundAttractionDistribution: false,
    // FA2 divides gravity by scalingRatio, so an exact zero would produce NaN.
    scalingRatio: bounded(forces.repel, DEFAULT_FORCES.repel, 0.000001, 8),
    // LayoutMotion caps world displacement by elapsed time before it reaches the screen.
    slowDown: 0.1,
    strongGravityMode: true,
  }
}

/** Small spring weights avoid FA2's weighted node mass overpowering the force controls. */
export function edgeWeight(forces: RendererForces, edgeType: EdgeType, parallelCount = 1): number {
  const link = bounded(forces.link, DEFAULT_FORCES.link, 0, 2)
  const distance = bounded(forces.distance, DEFAULT_FORCES.distance, 20, 120)
  const parallels = Math.max(1, Number.isFinite(parallelCount) ? parallelCount : 1)
  return (
    (BASE_EDGE_WEIGHT * link * (55 / distance) ** 2 * (edgeType === 'taxonomy' ? 0.85 : 1)) /
    parallels
  )
}

/** Expected world radius at the default force settings, also useful for stable framing. */
export function layoutRadius(count: number): number {
  return Math.max(24, 12 * Math.sqrt(Math.max(0, count)))
}

export function initialDiskPosition(index: number, count: number): { x: number; y: number } {
  if (count <= 1 || index <= 0) return { x: 0, y: 0 }
  const radius = layoutRadius(count) * 0.68 * Math.sqrt(index / (count - 1))
  const angle = index * GOLDEN_ANGLE
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
}

/** Reveal adjacent articles before moving to another connected component. */
export function buildGrowthOrder(
  nodes: string[],
  neighbors: (key: string) => string[],
  degree: (key: string) => number,
): string[] {
  const allowed = new Set(nodes)
  const compare = (left: string, right: string) =>
    degree(right) - degree(left) || (left < right ? -1 : left > right ? 1 : 0)
  const roots = [...allowed].sort(compare)
  const seen = new Set<string>()
  const order: string[] = []
  for (const root of roots) {
    if (seen.has(root)) continue
    const queue = [root]
    seen.add(root)
    for (let index = 0; index < queue.length; index++) {
      const key = queue[index]!
      order.push(key)
      for (const neighbor of neighbors(key)
        .filter((candidate) => allowed.has(candidate))
        .sort(compare)) {
        if (seen.has(neighbor)) continue
        seen.add(neighbor)
        queue.push(neighbor)
      }
    }
  }
  return order
}
