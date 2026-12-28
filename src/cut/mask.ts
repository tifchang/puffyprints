/** Operations on 0/1 pixel masks. */
export interface Mask {
  data: Uint8Array
  width: number
  height: number
}

/** Label 4-connected regions of set pixels. Label 0 is background. */
export function components({ data, width, height }: Mask): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(data.length)
  const sizes = [0]
  const stack = new Int32Array(data.length)
  for (let seed = 0; seed < data.length; seed++) {
    if (!data[seed] || labels[seed]) continue
    const label = sizes.length
    let top = 0
    let size = 0
    stack[top++] = seed
    labels[seed] = label
    const visit = (i: number) => {
      if (data[i] && !labels[i]) {
        labels[i] = label
        stack[top++] = i
      }
    }
    while (top) {
      const i = stack[--top]
      size++
      const x = i % width
      if (x > 0) visit(i - 1)
      if (x < width - 1) visit(i + 1)
      if (i >= width) visit(i - width)
      if (i < width * (height - 1)) visit(i + width)
    }
    sizes.push(size)
  }
  return { labels, sizes }
}

/** Drop regions smaller than minPixels, but always keep the largest. */
export function removeSpecks(mask: Mask, minPixels: number): { mask: Mask; removed: number } {
  const { labels, sizes } = components(mask)
  const largest = Math.max(...sizes)
  const keep = sizes.map((size, label) => label > 0 && (size >= minPixels || size === largest))
  const removed = sizes.filter((_, label) => label > 0 && !keep[label]).length
  if (!removed) return { mask, removed }
  return { mask: { ...mask, data: mask.data.map((_, i) => (keep[labels[i]] ? 1 : 0)) }, removed }
}

/** Set every background pixel that cannot reach the edge of the image. */
export function fillHoles(mask: Mask): Mask {
  const { width, height } = mask
  const { labels, sizes } = components({ ...mask, data: mask.data.map((v) => (v ? 0 : 1)) })
  const outside = new Uint8Array(sizes.length)
  for (let x = 0; x < width; x++) outside[labels[x]] = outside[labels[(height - 1) * width + x]] = 1
  for (let y = 0; y < height; y++) outside[labels[y * width]] = outside[labels[y * width + width - 1]] = 1
  return { ...mask, data: mask.data.map((v, i) => (v || !outside[labels[i]] ? 1 : 0)) }
}

export const isEmpty = ({ data }: Mask) => !data.includes(1)
