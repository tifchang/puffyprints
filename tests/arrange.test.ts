import { describe, expect, it } from 'vitest'
import { boundsOf, ellipseOutline, gapBetween, placePath, rectangleOutline } from '../src/cut/outline'
import { Packer } from '../src/editor/arrange'
import type { Path, Point } from '../src/printer/profile'

const options = { width: 96, height: 170, margin: 2, gap: 1.5 }

describe('auto-arrange', () => {
  it('keeps every sticker inside the margin and clear of the others', () => {
    const packer = new Packer(options)
    const shapes = [rectangleOutline(40, 30, 3, 1.25), ellipseOutline(25, 25, 1.25), rectangleOutline(18, 44, 0, 0)]
    const placed = Array.from({ length: 12 }, (_, i) => {
      const outline = shapes[i % 3]
      const spot = packer.place({ id: String(i % 3), outlines: [outline] })
      return spot && placePath(outline, spot.x, spot.y, 0)
    }).filter((path) => path !== null)
    expect(placed.length).toBeGreaterThan(7)
    placed.forEach((path, i) => {
      const { left, top, right, bottom } = boundsOf([path])
      expect(Math.min(left - 2, top - 2, 94 - right, 168 - bottom)).toBeGreaterThan(-0.05)
      for (const other of placed.slice(i + 1)) expect(gapBetween(path, other)).toBeGreaterThan(1.45)
    })
  })

  it('respects the margin and gap for awkward shapes at any angle', () => {
    const star = (radius: number, points: number): Path => {
      const path = Array.from({ length: points * 2 }, (_, i): Point => {
        const [r, a] = [i % 2 ? radius * 0.45 : radius, (i * Math.PI) / points + radius]
        return [r * Math.cos(a), r * Math.sin(a)]
      })
      return [...path, path[0]]
    }
    const packer = new Packer(options)
    const placed = Array.from({ length: 30 }, (_, i) => {
      const outline = placePath(star(8 + (i % 5) * 2.37, 3 + (i % 4)), 0, 0, i * 37)
      const spot = packer.place({ id: String(i), outlines: [outline] })
      return spot && placePath(outline, spot.x, spot.y, 0)
    }).filter((path) => path !== null)
    expect(placed.length).toBeGreaterThan(12)
    placed.forEach((path, i) => {
      const { left, top, right, bottom } = boundsOf([path])
      expect(Math.min(left - 2, top - 2, 94 - right, 168 - bottom)).toBeGreaterThan(-1e-6)
      for (const other of placed.slice(i + 1)) expect(gapBetween(path, other)).toBeGreaterThan(1.2)
    })
  })

  it('works around stickers that stay put, and stops when full', () => {
    const packer = new Packer(options)
    const wide = rectangleOutline(90, 80, 0, 0)
    packer.block({ id: 'a', outlines: [wide] }, 48, 43)
    const spot = packer.place({ id: 'b', outlines: [wide] })!
    expect(spot.y - 40).toBeGreaterThan(84.4)
    expect(packer.place({ id: 'b', outlines: [wide] })).toBeNull()
  })
})
