import { describe, expect, it } from 'vitest'
import { boundsOf, contains, ellipseOutline, gapBetween, marginFor, outlineFromAlpha, placePath, rectangleOutline, TRACE_PX_PER_MM } from '../src/cut/outline'
import { addBleed, removeBackground, type Pixels } from '../src/cut/pixels'
import { signedArea } from '../src/printer/plt'

const S = TRACE_PX_PER_MM
type Test = (x: number, y: number) => boolean
/** Paint alpha for a shape given in millimetres. */
function paint(widthMm: number, heightMm: number, inside: Test) {
  const [width, height] = [widthMm * S, heightMm * S]
  const alpha = new Uint8Array(width * height)
  for (let i = 0; i < alpha.length; i++) if (inside(((i % width) + 0.5) / S, (Math.floor(i / width) + 0.5) / S)) alpha[i] = 255
  return [alpha, width, height] as const
}
const box = (l: number, t: number, r: number, b: number): Test => (x, y) => x > l && x < r && y > t && y < b
const plain = { borderMm: 0, smoothMm: 0, onePiece: false }
const near = (actual: number, expected: number, within = 0.06) => expect(Math.abs(actual - expected)).toBeLessThan(within)

describe('outlines', () => {
  it.each([0, 0.5, 1.25, 3])('grows a shape by exactly a %s mm border', (borderMm) => {
    for (const smoothMm of [0, 0.8]) {
      const { paths } = outlineFromAlpha(...paint(40, 40, box(12, 14, 27, 25)), { ...plain, borderMm, smoothMm })
      expect(paths).toHaveLength(1)
      const { left, top, right, bottom } = boundsOf(paths)
      near(left, 12 - borderMm)
      near(top, 14 - borderMm)
      near(right, 27 + borderMm)
      near(bottom, 25 + borderMm)
    }
  })

  it('keeps an L shape the right way up', () => {
    // Tall stem on the left, foot at the bottom right.
    const { paths } = outlineFromAlpha(...paint(30, 30, (x, y) => box(5, 5, 10, 25)(x, y) || box(5, 20, 25, 25)(x, y)), plain)
    expect(contains(paths[0], [7, 7])).toBe(true)
    expect(contains(paths[0], [22, 22])).toBe(true)
    expect(contains(paths[0], [22, 7])).toBe(false)
  })

  it('cuts a ring once, ignoring its hole', () => {
    const ring: Test = (x, y) => Math.hypot(x - 15, y - 15) < 10 && Math.hypot(x - 15, y - 15) > 5
    for (const borderMm of [0, 1]) {
      const { paths } = outlineFromAlpha(...paint(30, 30, ring), { ...plain, borderMm })
      expect(paths).toHaveLength(1)
      near(Math.abs(signedArea(paths[0])), Math.PI * (10 + borderMm) ** 2, 1.5)
    }
  })

  it('ignores specks and says so', () => {
    const art: Test = (x, y) => box(10, 10, 20, 20)(x, y) || box(3, 3, 3.3, 3.3)(x, y)
    expect(outlineFromAlpha(...paint(30, 30, art), plain)).toMatchObject({ specksIgnored: 1, paths: { length: 1 } })
  })

  it('joins nearby pieces when asked, and otherwise cuts them apart', () => {
    const letters: Test = (x, y) => box(15, 15, 19, 30)(x, y) || box(23, 15, 27, 30)(x, y) || box(31, 15, 35, 30)(x, y)
    const art = paint(50, 45, letters)
    expect(outlineFromAlpha(...art, { borderMm: 1, smoothMm: 0.5, onePiece: false }).paths).toHaveLength(3)
    const joined = outlineFromAlpha(...art, { borderMm: 1, smoothMm: 0.5, onePiece: true })
    expect(joined.paths).toHaveLength(1)
    expect(contains(joined.paths[0], [21, 22])).toBe(true)
  })

  it('warns about parts thin enough to tear', () => {
    const lolly: Test = (x, y) => Math.hypot(x - 15, y - 10) < 6 || box(14.6, 10, 15.4, 27)(x, y)
    expect(outlineFromAlpha(...paint(30, 30, lolly), plain).thin).toBe(true)
    expect(outlineFromAlpha(...paint(30, 30, lolly), { ...plain, borderMm: 1.25 }).thin).toBe(false)
  })

  it('returns nothing for a blank image', () => {
    expect(outlineFromAlpha(...paint(10, 10, () => false), plain).paths).toEqual([])
  })

  it('asks for enough margin to hold the border', () => {
    expect(marginFor({ borderMm: 6, smoothMm: 1, onePiece: true })).toBeGreaterThan(14)
  })
})

describe('shapes and spacing', () => {
  it('sizes rectangles and ellipses including the border', () => {
    expect(boundsOf([rectangleOutline(40, 20, 3, 1)])).toMatchObject({ left: -21, right: 21, top: -11, bottom: 11 })
    expect(boundsOf([ellipseOutline(40, 20, 1)]).right).toBeCloseTo(21, 3)
    expect(rectangleOutline(10, 10, 0, 0)).toHaveLength(5)
  })

  it('turns clockwise, like the editor', () => {
    const [point] = placePath([[10, 0]], 50, 50, 90)
    expect(point[0]).toBeCloseTo(50)
    expect(point[1]).toBeCloseTo(60)
  })

  it('measures the gap between stickers, and overlap as zero', () => {
    const square = rectangleOutline(10, 10, 0, 0)
    expect(gapBetween(placePath(square, 10, 10, 0), placePath(square, 20.7, 10, 0))).toBeCloseTo(0.7)
    expect(gapBetween(placePath(square, 10, 10, 0), placePath(square, 15, 15, 0))).toBe(0)
    expect(gapBetween(placePath(square, 10, 10, 0), rectangleOutline(50, 50, 0, 0))).toBe(0)
  })
})

describe('pixels', () => {
  const picture = (size: number, colour: (x: number, y: number) => number[]): Pixels => ({
    width: size, height: size, data: Uint8ClampedArray.from({ length: size * size }, (_, i) => i).length ? new Uint8ClampedArray(Array.from({ length: size * size }, (_, i) => colour(i % size, Math.floor(i / size))).flat()) : new Uint8ClampedArray(),
  })
  const at = ({ data, width }: Pixels, x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)]

  it('bleeds edge colour outward by the radius and no further', () => {
    const red = picture(30, (x, y) => (x > 9 && x < 20 && y > 9 && y < 20 ? [200, 10, 10, 255] : [0, 0, 0, 0]))
    const out = addBleed(red, 4)
    expect(at(out, 6, 15)).toEqual([200, 10, 10, 255])
    expect(at(out, 4, 15)[3]).toBe(0)
  })

  it('removes the surrounding white but keeps white inside the subject', () => {
    const face = picture(40, (x, y) => (Math.hypot(x - 20, y - 20) < 3 || Math.hypot(x - 20, y - 20) > 12 ? [255, 255, 255, 255] : [30, 60, 160, 255]))
    const out = removeBackground(face, 30)
    expect(at(out, 1, 1)[3]).toBe(0)
    expect(at(out, 20, 20)).toEqual([255, 255, 255, 255])
    expect(at(out, 28, 20)[3]).toBe(255)
  })
})
