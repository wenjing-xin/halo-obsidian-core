interface Point {
  x: number
  y: number
}

/** Applies worker positions at a bounded speed, independently of worker/message frequency. */
export class LayoutMotion {
  private positions = new Map<string, Point>()
  private pinned = new Map<string, Point>()
  private startedAt = 0
  private until = 0
  private lastBatchAt = 0
  private elapsed = 0
  private maxStep = 0
  private peakSpeed = 0
  private quietMs = 0

  reset(nodes: Iterable<readonly [string, Point]>): void {
    this.positions = new Map(Array.from(nodes, ([key, point]) => [key, { x: point.x, y: point.y }]))
    this.pinned.clear()
    this.quietMs = 0
  }

  position(key: string): Point | undefined {
    return this.positions.get(key)
  }

  reheat(duration: number, now: number): void {
    this.startedAt = now
    this.until = now + duration
    this.lastBatchAt = now
    this.quietMs = 0
  }

  pin(key: string, point: Point): void {
    this.pinned.set(key, { x: point.x, y: point.y })
    this.positions.set(key, { x: point.x, y: point.y })
  }

  unpin(key: string): void {
    this.pinned.delete(key)
  }

  get dragging(): boolean {
    return this.pinned.size > 0
  }

  beginBatch(now: number, distance: number): void {
    this.elapsed = Math.max(0, Math.min(32, now - this.lastBatchAt))
    this.lastBatchAt = now
    const progress = Math.min(
      1,
      Math.max(0, (now - this.startedAt) / Math.max(1, this.until - this.startedAt)),
    )
    const heat = this.dragging ? 1 : (1 - progress) ** 1.5
    this.maxStep = (Math.max(20, distance) * 1.6 * heat * this.elapsed) / 1000
    this.peakSpeed = 0
  }

  accept(key: string, proposed: Point): Point {
    const held = this.pinned.get(key)
    if (held) return { ...held }
    const previous = this.positions.get(key) ?? { x: 0, y: 0 }
    if (!Number.isFinite(proposed.x) || !Number.isFinite(proposed.y)) return { ...previous }
    const dx = proposed.x - previous.x
    const dy = proposed.y - previous.y
    const length = Math.hypot(dx, dy)
    const fraction = length > 0 ? Math.min(1, this.maxStep / length) : 0
    const next = { x: previous.x + dx * fraction, y: previous.y + dy * fraction }
    this.peakSpeed = Math.max(
      this.peakSpeed,
      (length * fraction) / Math.max(0.001, this.elapsed / 1000),
    )
    this.positions.set(key, next)
    return { ...next }
  }

  endBatch(_now: number): void {
    this.quietMs = this.peakSpeed < 0.05 ? this.quietMs + this.elapsed : 0
  }

  isSettled(now: number): boolean {
    return (
      !this.dragging && (now >= this.until || (now - this.startedAt >= 1200 && this.quietMs >= 400))
    )
  }
}
