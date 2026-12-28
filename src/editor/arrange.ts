/** Packs stickers by their real cut shape, so hearts and stars can nest. */
import { boundsOf, contains, placePath } from '../cut/outline'
import { distanceTo } from '../cut/distance'
import type { Path } from '../printer/profile'

const CELLS_PER_MM = 2

export interface Piece {
  id: string
  /** Cut outlines relative to the item's centre, already rotated. */
  outlines: Path[]
}

export interface PackOptions {
  width: number
  height: number
  margin: number
  gap: number
}

interface Stamp {
  width: number
  height: number
  /** Cells covered by the sticker, and by the sticker plus its clearance. */
  solid: [number, number][]
  padded: [number, number][]
  /** From the stamp's corner to the item's centre, in mm. */
  originX: number
  originY: number
  /** Real size and padding, since cells only approximate the outline. */
  widthMm: number
  heightMm: number
  pad: number
}

function stampOf({ outlines }: Piece, gap: number): Stamp {
  const { left, top, right, bottom } = boundsOf(outlines)
  const pad = Math.ceil(gap * CELLS_PER_MM) + 2
  const width = Math.ceil((right - left) * CELLS_PER_MM) + pad * 2
  const height = Math.ceil((bottom - top) * CELLS_PER_MM) + pad * 2
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const point = [left + (x + 0.5 - pad) / CELLS_PER_MM, top + (y + 0.5 - pad) / CELLS_PER_MM] as const
      if (outlines.some((path) => contains(path, point))) data[y * width + x] = 1
    }
  }
  const { distance } = distanceTo(data, width, height)
  const solid: [number, number][] = []
  const padded: [number, number][] = []
  distance.forEach((d, i) => {
    const cell: [number, number] = [i % width, Math.floor(i / width)]
    if (d === 0) solid.push(cell)
    // The extra covers rounding on both sides, so the final gap is never short.
    if (d <= gap * CELLS_PER_MM + 1.5) padded.push(cell)
  })
  return { width, height, solid, padded, originX: pad / CELLS_PER_MM - left, originY: pad / CELLS_PER_MM - top, widthMm: right - left, heightMm: bottom - top, pad }
}

export class Packer {
  private readonly columns: number
  private readonly rows: number
  private readonly taken: Uint8Array
  private readonly stamps = new Map<string, Stamp>()

  constructor(private readonly options: PackOptions) {
    this.columns = Math.ceil((options.width - options.margin * 2) * CELLS_PER_MM)
    this.rows = Math.ceil((options.height - options.margin * 2) * CELLS_PER_MM)
    this.taken = new Uint8Array(this.columns * this.rows)
  }

  /** Mark space used by a sticker that stays where it is. */
  block(piece: Piece, x: number, y: number) {
    const outlines = piece.outlines.map((path) => placePath(path, x, y, 0))
    const { margin, gap } = this.options
    const stamp = stampOf({ ...piece, outlines }, gap)
    const column = Math.round((-stamp.originX - margin) * CELLS_PER_MM)
    const row = Math.round((-stamp.originY - margin) * CELLS_PER_MM)
    this.fill(stamp, column, row)
  }

  /** First free spot reading down the sheet, or null when it is full. */
  place(piece: Piece): { x: number; y: number } | null {
    if (!piece.outlines.length) return null
    let stamp = this.stamps.get(piece.id)
    if (!stamp) this.stamps.set(piece.id, (stamp = stampOf(piece, this.options.gap)))
    const { solid } = stamp
    // Check a scattering of cells first; most bad spots fail straight away.
    const order = solid.map((cell, i) => [cell, (i * 7919) % solid.length] as const).sort((a, b) => a[1] - b[1]).map(([cell]) => cell)
    const { width, height, margin } = this.options
    const lastRow = (height - margin * 2 - stamp.heightMm) * CELLS_PER_MM - stamp.pad
    const lastColumn = (width - margin * 2 - stamp.widthMm) * CELLS_PER_MM - stamp.pad
    for (let row = -stamp.pad; row <= lastRow; row++) {
      search: for (let column = -stamp.pad; column <= lastColumn; column++) {
        for (const [x, y] of order) {
          const [cx, cy] = [column + x, row + y]
          if (this.taken[cy * this.columns + cx]) continue search
        }
        this.fill(stamp, column, row)
        return { x: margin + column / CELLS_PER_MM + stamp.originX, y: margin + row / CELLS_PER_MM + stamp.originY }
      }
    }
    return null
  }

  private fill(stamp: Stamp, column: number, row: number) {
    for (const [x, y] of stamp.padded) {
      const [cx, cy] = [column + x, row + y]
      if (cx >= 0 && cy >= 0 && cx < this.columns && cy < this.rows) this.taken[cy * this.columns + cx] = 1
    }
  }
}
