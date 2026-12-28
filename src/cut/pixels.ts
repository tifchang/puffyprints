import { distanceTo } from './distance'

/** Plain RGBA pixels, so this file works in tests as well as in the browser. */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Extend edge colours outward, so a slightly misplaced cut never shows bare paper. */
export function addBleed({ data, width, height }: Pixels, radiusPx: number): Pixels {
  const solid = new Uint8Array(width * height)
  for (let i = 0; i < solid.length; i++) solid[i] = data[i * 4 + 3] >= 250 ? 1 : 0
  const { distance, nearest } = distanceTo(solid, width, height)
  const out = new Uint8ClampedArray(data)
  for (let i = 0; i < solid.length; i++) {
    if (solid[i] || distance[i] > radiusPx) continue
    const from = nearest[i] * 4
    const alpha = data[i * 4 + 3] / 255
    // Keep soft edge pixels, laid over the extended colour.
    for (let c = 0; c < 3; c++) out[i * 4 + c] = data[i * 4 + c] * alpha + data[from + c] * (1 - alpha)
    out[i * 4 + 3] = 255
  }
  return { data: out, width, height }
}

/**
 * Clear the plain area around a subject by spreading inward from the image's
 * edges. Enclosed areas of the same colour stay, so white eyes survive.
 */
export function removeBackground({ data, width, height }: Pixels, tolerance: number): Pixels {
  const cleared = new Uint8Array(width * height)
  const queue = new Int32Array(width * height)
  let tail = 0
  // Compare with the typical edge colour, so gradual changes cannot creep into the subject.
  const edge: number[] = []
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x)
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1)
  const median = (channel: number) => edge.map((i) => data[i * 4 + channel]).sort((a, b) => a - b)[edge.length >> 1]
  const key = [median(0), median(1), median(2)]
  const difference = (i: number) => Math.hypot(data[i * 4] - key[0], data[i * 4 + 1] - key[1], data[i * 4 + 2] - key[2])
  const visit = (i: number) => {
    if (!cleared[i] && (data[i * 4 + 3] < 128 || difference(i) <= tolerance)) {
      cleared[i] = 1
      queue[tail++] = i
    }
  }
  edge.forEach(visit)
  for (let head = 0; head < tail; head++) {
    const i = queue[head]
    const x = i % width
    if (x > 0) visit(i - 1)
    if (x < width - 1) visit(i + 1)
    if (i >= width) visit(i - width)
    if (i < width * (height - 1)) visit(i + width)
  }
  const out = new Uint8ClampedArray(data)
  for (let i = 0; i < cleared.length; i++) {
    if (cleared[i]) {
      out[i * 4 + 3] = 0
      continue
    }
    // Soften the pixels on the boundary, which still hold some background colour.
    const x = i % width
    const touches = (x > 0 && cleared[i - 1]) || (x < width - 1 && cleared[i + 1]) || cleared[i - width] || cleared[i + width]
    if (touches) out[i * 4 + 3] = Math.min(data[i * 4 + 3], 255 * Math.min(1, difference(i) / (tolerance * 2 + 1)))
  }
  return { data: out, width, height }
}
