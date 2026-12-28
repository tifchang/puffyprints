/** Exact Euclidean distance transform (Felzenszwalb & Huttenlocher), also returning the nearest source pixel. */
export interface DistanceField {
  /** Distance in pixels between pixel centres; Infinity when there is no source at all. */
  distance: Float32Array
  nearest: Int32Array
}

export function distanceTo(source: Uint8Array, width: number, height: number, wanted: 0 | 1 = 1): DistanceField {
  const size = Math.max(width, height)
  const far = 1e12
  const squared = new Float64Array(width * height)
  const nearest = new Int32Array(width * height).fill(-1)
  for (let i = 0; i < squared.length; i++) {
    const hit = (source[i] ? 1 : 0) === wanted
    squared[i] = hit ? 0 : far
    if (hit) nearest[i] = i
  }
  const f = new Float64Array(size)
  const from = new Int32Array(size)
  const v = new Int32Array(size)
  const z = new Float64Array(size + 1)

  const pass = (count: number, offset: number, stride: number) => {
    for (let i = 0; i < count; i++) {
      f[i] = squared[offset + i * stride]
      from[i] = nearest[offset + i * stride]
    }
    let k = -1
    for (let q = 0; q < count; q++) {
      if (f[q] >= far) continue
      let s = -Infinity
      while (k >= 0) {
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]))
        if (s > z[k]) break
        k--
      }
      if (k < 0) s = -Infinity
      k++
      v[k] = q
      z[k] = s
      z[k + 1] = Infinity
    }
    if (k < 0) return
    let j = 0
    for (let q = 0; q < count; q++) {
      while (z[j + 1] < q) j++
      const gap = q - v[j]
      squared[offset + q * stride] = gap * gap + f[v[j]]
      nearest[offset + q * stride] = from[v[j]]
    }
  }

  for (let x = 0; x < width; x++) pass(height, x, width)
  for (let y = 0; y < height; y++) pass(width, y * width, 1)
  const distance = new Float32Array(squared.length)
  for (let i = 0; i < distance.length; i++) distance[i] = squared[i] >= far ? Infinity : Math.sqrt(squared[i])
  return { distance, nearest }
}
