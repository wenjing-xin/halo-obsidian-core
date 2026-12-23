import { expect, it } from 'vitest'
import { LayoutMotion } from '../layout-motion'

it('limits large worker jumps by elapsed time instead of the number of worker messages', () => {
  function travel(step: number) {
    const motion = new LayoutMotion()
    motion.reset([['a', { x: 0, y: 0 }]])
    motion.reheat(2000, 0)
    for (let now = step; now <= 160; now += step) {
      motion.beginBatch(now, 55)
      motion.accept('a', { x: 1000, y: 0 })
      motion.endBatch(now)
    }
    return motion.position('a')!.x
  }
  expect(travel(16)).toBeGreaterThan(0)
  expect(travel(16)).toBeLessThan(20)
  expect(Math.abs(travel(4) - travel(16))).toBeLessThan(1)
})

it('holds the dragged node at the pointer while letting neighbors react', () => {
  const motion = new LayoutMotion()
  motion.reset([
    ['held', { x: 0, y: 0 }],
    ['neighbor', { x: 20, y: 0 }],
  ])
  motion.reheat(2500, 0)
  motion.pin('held', { x: 75, y: 25 })
  motion.beginBatch(16, 55)
  expect(motion.accept('held', { x: -100, y: -100 })).toEqual({ x: 75, y: 25 })
  const neighbor = motion.accept('neighbor', { x: 50, y: 10 })
  expect(neighbor.x).toBeGreaterThan(20)
  expect(neighbor.y).toBeGreaterThan(0)
  motion.unpin('held')
  motion.beginBatch(32, 55)
  expect(motion.accept('held', { x: 55, y: 25 }).x).toBeLessThan(75)
})

it('settles quiet layouts, stays live during drag, and can be reheated without moving nodes', () => {
  const motion = new LayoutMotion()
  motion.reset([['a', { x: 5, y: 6 }]])
  motion.reheat(2500, 0)
  for (let now = 16; now <= 1408; now += 16) {
    motion.beginBatch(now, 55)
    motion.accept('a', { x: 5, y: 6 })
    motion.endBatch(now)
  }
  expect(motion.isSettled(1408)).toBe(true)
  motion.pin('a', { x: 5, y: 6 })
  expect(motion.isSettled(3000)).toBe(false)
  motion.unpin('a')
  motion.reheat(2500, 3000)
  expect(motion.isSettled(3001)).toBe(false)
  expect(motion.position('a')).toEqual({ x: 5, y: 6 })
})

it('keeps finite coordinates if a worker returns invalid values and drops removed nodes', () => {
  const motion = new LayoutMotion()
  motion.reset([
    ['a', { x: 5, y: 6 }],
    ['removed', { x: 8, y: 9 }],
  ])
  motion.reheat(2500, 0)
  motion.beginBatch(16, 55)
  expect(motion.accept('a', { x: NaN, y: Infinity })).toEqual({ x: 5, y: 6 })
  motion.reset([['a', { x: 5, y: 6 }]])
  expect(motion.position('removed')).toBeUndefined()
})
