import type { Path, Point } from '../printer/profile'
import { signedArea } from '../printer/plt'

/**
 * Marching squares with interpolation. Returns closed outlines around the areas
 * where field >= level, in pixel-centre coordinates. The field must be below the
 * level along its whole edge, so every outline closes.
 */
export function traceField(field: Float32Array, width: number, height: number, level: number): Path[] {
  // Each crossing sits on one grid edge: horizontal edges are even keys, vertical odd.
  const next = new Map<number, number>()
  const horizontal = (x: number, y: number) => (y * width + x) * 2
  const vertical = (x: number, y: number) => (y * width + x) * 2 + 1
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x
      const a = field[i] >= level
      const b = field[i + 1] >= level
      const c = field[i + width + 1] >= level
      const d = field[i + width] >= level
      const kind = (a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (d ? 1 : 0)
      if (kind === 0 || kind === 15) continue
      const top = horizontal(x, y)
      const bottom = horizontal(x, y + 1)
      const left = vertical(x, y)
      const right = vertical(x + 1, y)
      // Directed so the inside is always on the same hand.
      switch (kind) {
        case 1: next.set(left, bottom); break
        case 2: next.set(bottom, right); break
        case 3: next.set(left, right); break
        case 4: next.set(right, top); break
        case 6: next.set(bottom, top); break
        case 7: next.set(left, top); break
        case 8: next.set(top, left); break
        case 9: next.set(top, bottom); break
        case 11: next.set(top, right); break
        case 12: next.set(right, left); break
        case 13: next.set(right, bottom); break
        case 14: next.set(bottom, left); break
        // Diagonal touches are kept apart, matching 4-connected regions.
        case 5: next.set(left, bottom); next.set(right, top); break
        case 10: next.set(top, left); next.set(bottom, right); break
      }
    }
  }
  const locate = (key: number): Point => {
    const i = key >> 1
    const x = i % width
    const y = (i - x) / width
    const j = key & 1 ? i + width : i + 1
    const t = (level - field[i]) / (field[j] - field[i])
    // A zero-length step would come from t being exactly 0 or 1.
    const safe = Number.isFinite(t) ? Math.min(0.999, Math.max(0.001, t)) : 0.5
    return key & 1 ? [x, y + safe] : [x + safe, y]
  }
  const paths: Path[] = []
  while (next.size) {
    const [start] = next.keys()
    const path: Path = []
    let key: number | undefined = start
    while (key !== undefined) {
      path.push(locate(key))
      const following: number | undefined = next.get(key)
      next.delete(key)
      key = following === start ? undefined : following
    }
    path.push(path[0])
    if (path.length >= 4) paths.push(path)
  }
  return paths
}

function simplifyOpen(points: Path, tolerance: number): Path {
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [start, stop] = stack.pop()!
    const [ax, ay] = points[start]
    const dx = points[stop][0] - ax
    const dy = points[stop][1] - ay
    const length2 = dx * dx + dy * dy
    let worst = tolerance
    let middle = -1
    for (let i = start + 1; i < stop; i++) {
      const px = points[i][0] - ax
      const py = points[i][1] - ay
      const t = length2 ? Math.min(1, Math.max(0, (px * dx + py * dy) / length2)) : 0
      const off = Math.hypot(px - t * dx, py - t * dy)
      if (off > worst) [worst, middle] = [off, i]
    }
    if (middle > 0) {
      keep[middle] = 1
      stack.push([start, middle], [middle, stop])
    }
  }
  return points.filter((_, i) => keep[i])
}

/** Ramer-Douglas-Peucker on a closed outline. */
export function simplifyClosed(path: Path, tolerance: number): Path {
  let pivot = 0
  let farthest = 0
  path.forEach((point, i) => {
    const d = Math.hypot(point[0] - path[0][0], point[1] - path[0][1])
    if (d > farthest) [farthest, pivot] = [d, i]
  })
  if (!pivot) return path
  const simplified = [...simplifyOpen(path.slice(0, pivot + 1), tolerance).slice(0, -1), ...simplifyOpen(path.slice(pivot), tolerance)]
  return simplified.length >= 4 && signedArea(simplified) ? simplified : path
}
