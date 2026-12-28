import type { Path, Point } from '../printer/profile'
import { signedArea } from '../printer/plt'
import { distanceTo } from './distance'
import { components, fillHoles, isEmpty, removeSpecks, type Mask } from './mask'
import { simplifyClosed, traceField } from './trace'

/** Tracing resolution. Interpolation makes the result finer than one pixel. */
export const TRACE_PX_PER_MM = 12
const SIMPLIFY_MM = 0.02
const SPECK_MM2 = 0.5
/** Parts narrower than this tend to tear when peeled. */
const THIN_MM = 1.5
/** How far apart pieces can be and still be joined into one sticker. */
const MAX_JOIN_MM = 8

export interface OutlineOptions {
  borderMm: number
  /** Notches narrower than twice this are bridged over. */
  smoothMm: number
  /** Join separate pieces, such as the letters of a word, into one sticker. */
  onePiece: boolean
}

export interface OutlineResult {
  /** Closed outlines in millimetres from the image's top left. */
  paths: Path[]
  specksIgnored: number
  thin: boolean
}

/** Alpha must include enough transparent margin to hold the border; see marginFor. */
export function outlineFromAlpha(alpha: Uint8Array | Uint8ClampedArray, width: number, height: number, options: OutlineOptions, pxPerMm = TRACE_PX_PER_MM): OutlineResult {
  const raw: Mask = { data: Uint8Array.from(alpha, (a) => (a >= 128 ? 1 : 0)), width, height }
  if (isEmpty(raw)) return { paths: [], specksIgnored: 0, thin: false }
  const cleaned = removeSpecks(raw, SPECK_MM2 * pxPerMm * pxPerMm)
  const art = fillHoles(cleaned.mask)
  const border = Math.max(0, options.borderMm) * pxPerMm
  // Distances run between pixel centres; the true edge is half a pixel nearer.
  const outside = distanceTo(art.data, width, height).distance

  const grow = (smooth: number) => {
    const grown = fillHoles({ width, height, data: Uint8Array.from(outside, (d) => (d - 0.5 <= border + smooth ? 1 : 0)) })
    const inside = distanceTo(grown.data, width, height, 0).distance
    const field = inside.map((d) => d - 0.5 - smooth)
    const mask = fillHoles({ width, height, data: Uint8Array.from(field, (d) => (d >= 0 ? 1 : 0)) })
    return { field, mask, pieces: components(mask).sizes.length - 1 }
  }

  const smooth = Math.max(0, options.smoothMm) * pxPerMm
  let shape = grow(smooth)
  if (options.onePiece && shape.pieces > 1) {
    let low = smooth
    let high = MAX_JOIN_MM * pxPerMm
    let joined = grow(high)
    if (joined.pieces === 1) {
      while (high - low > 0.25 * pxPerMm) {
        const middle = (low + high) / 2
        const attempt = grow(middle)
        if (attempt.pieces === 1) [high, joined] = [middle, attempt]
        else low = middle
      }
      shape = joined
    }
  }

  // With no border or smoothing, the alpha itself gives a finer edge than any mask.
  const direct = border === 0 && smooth === 0 && shape.pieces === components(art).sizes.length - 1
  const field = direct ? Float32Array.from(alpha, (a, i) => (art.data[i] ? Math.max(a, 128) : Math.min(a, 127))) : shape.field
  const paths = traceField(field, width, height, direct ? 127.5 : 0)
    // Outer edges only: a hole would be a loose island of backing.
    .filter((path) => signedArea(path) * outerSign > 0 && Math.abs(signedArea(path)) > SPECK_MM2 * pxPerMm * pxPerMm)
    .map((path) => simplifyClosed(path.map(([x, y]): Point => [(x + 0.5) / pxPerMm, (y + 0.5) / pxPerMm]), SIMPLIFY_MM))

  return { paths, specksIgnored: cleaned.removed, thin: isThin(shape.mask, pxPerMm) }
}

/** The tracer walks outer edges in one direction and holes in the other. */
const outerSign = (() => {
  const field = new Float32Array(25)
  field[12] = 1
  return Math.sign(signedArea(traceField(field, 5, 5, 0.5)[0]))
})()

/** True when shaving the shape down and growing it back loses a noticeable part. */
function isThin({ data, width, height }: Mask, pxPerMm: number): boolean {
  const radius = (THIN_MM / 2) * pxPerMm
  const inside = distanceTo(data, width, height, 0).distance
  const core = Uint8Array.from(inside, (d) => (d - 0.5 >= radius ? 1 : 0))
  const back = distanceTo(core, width, height).distance
  let lost = 0
  for (let i = 0; i < data.length; i++) if (data[i] && back[i] - 0.5 > radius + 0.35 * pxPerMm) lost++
  return lost > 0.4 * pxPerMm * pxPerMm
}

/** Transparent margin, in mm, that the image needs around it before tracing. */
export const marginFor = ({ borderMm, onePiece }: OutlineOptions) => borderMm + (onePiece ? MAX_JOIN_MM : 3) + 1

const ARC_STEP_MM = 0.25

function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Point[] {
  const steps = Math.max(2, Math.ceil((Math.abs(to - from) * Math.max(rx, ry)) / ARC_STEP_MM))
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const angle = from + ((to - from) * i) / steps
    return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]
  })
}

/** Rounded rectangle centred on 0,0, grown by the border with matching corners. */
export function rectangleOutline(width: number, height: number, cornerMm: number, borderMm: number): Path {
  const w = width / 2 + borderMm
  const h = height / 2 + borderMm
  const r = Math.min(cornerMm > 0 || borderMm > 0 ? cornerMm + borderMm : 0, w, h)
  if (r <= 0.01) return [[-w, -h], [w, -h], [w, h], [-w, h], [-w, -h]]
  const quarter = Math.PI / 2
  const path = [
    ...arc(w - r, -h + r, r, r, -quarter, 0), ...arc(w - r, h - r, r, r, 0, quarter),
    ...arc(-w + r, h - r, r, r, quarter, 2 * quarter), ...arc(-w + r, -h + r, r, r, 2 * quarter, 3 * quarter),
  ]
  return [...path, path[0]]
}

export function ellipseOutline(width: number, height: number, borderMm: number): Path {
  const path = arc(0, 0, width / 2 + borderMm, height / 2 + borderMm, 0, 2 * Math.PI)
  path[path.length - 1] = path[0]
  return path
}

export function placePath(path: Path, x: number, y: number, degrees: number): Path {
  const angle = (degrees * Math.PI) / 180
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  return path.map(([px, py]): Point => [x + px * cos - py * sin, y + px * sin + py * cos])
}

export interface Bounds { left: number; top: number; right: number; bottom: number }

export function boundsOf(paths: Path[]): Bounds {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  for (const path of paths) {
    for (const [x, y] of path) {
      bounds.left = Math.min(bounds.left, x)
      bounds.right = Math.max(bounds.right, x)
      bounds.top = Math.min(bounds.top, y)
      bounds.bottom = Math.max(bounds.bottom, y)
    }
  }
  return bounds
}

export function contains(path: Path, [x, y]: Point): boolean {
  let inside = false
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]
    const [bx, by] = path[i]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  }
  return inside
}

/** Shortest gap between two outlines; 0 when they cross or one holds the other. */
export function gapBetween(a: Path, b: Path, limit = Infinity): number {
  const [ba, bb] = [boundsOf([a]), boundsOf([b])]
  const apart = Math.hypot(Math.max(0, ba.left - bb.right, bb.left - ba.right), Math.max(0, ba.top - bb.bottom, bb.top - ba.bottom))
  if (apart >= limit) return apart
  if (contains(a, b[0]) || contains(b, a[0])) return 0
  let best = Infinity
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      best = Math.min(best, segmentGap(a[i - 1], a[i], b[j - 1], b[j]))
      if (best === 0) return 0
    }
  }
  return best
}

function segmentGap(a: Point, b: Point, c: Point, d: Point): number {
  const side = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0
  return Math.min(pointGap(a, c, d), pointGap(b, c, d), pointGap(c, a, b), pointGap(d, a, b))
}

function pointGap(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length2 = dx * dx + dy * dy
  const t = length2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}
