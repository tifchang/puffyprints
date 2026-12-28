import { SHEET } from '../printer/profile'

export type CutShape = 'contour' | 'rect' | 'ellipse' | 'none'

export interface CutOptions {
  shape: CutShape
  borderMm: number
  borderColor: string
  /** Contour only. */
  smoothMm: number
  onePiece: boolean
  /** Rectangle only. */
  cornerMm: number
}

interface BaseItem {
  id: string
  /** Centre and size in sheet millimetres, before rotation. */
  x: number
  y: number
  w: number
  h: number
  rotation: number
  cut: CutOptions
}

export interface ImageItem extends BaseItem {
  type: 'image'
  /** null is an empty photo frame waiting for a picture. */
  assetId: string | null
  /** The untouched picture, kept so background removal can be redone or undone. */
  originalId?: string
  /** Which part shows when the frame and picture have different proportions. */
  zoom: number
  panX: number
  panY: number
}

export interface TextItem extends BaseItem {
  type: 'text'
  text: string
  font: string
  color: string
  bold: boolean
}

export const SHAPES = ['circle', 'rounded', 'heart', 'star', 'burst', 'speech'] as const
export type ShapeName = (typeof SHAPES)[number]

export interface ShapeItem extends BaseItem {
  type: 'shape'
  shape: ShapeName
  color: string
}

export type Item = ImageItem | TextItem | ShapeItem
export type DocKind = 'sticker' | 'photo'

/** A picture printed behind everything. It is part of the sheet, so it is never cut, selected or arranged. */
export interface Backdrop {
  assetId: string
  zoom: number
  panX: number
  panY: number
}

export interface Doc {
  id: string
  name: string
  kind: DocKind
  background: string
  backdrop?: Backdrop
  /** Back to front. */
  items: Item[]
}

/** 4 x 7 sticker sheet (its usable design area) or 4 x 6 photo paper. */
export const SIZES: Record<DocKind, { width: number; height: number; label: string }> = {
  sticker: { ...SHEET, label: '4 x 7 sticker sheet' },
  photo: { width: 101.6, height: 152.4, label: '4 x 6 photo paper' },
}

export const FONTS = [
  { name: 'Gabarito Variable', label: 'Gabarito' },
  { name: 'Pacifico', label: 'Pacifico' },
  { name: 'Bangers', label: 'Bangers' },
  { name: 'Caveat Variable', label: 'Caveat' },
  { name: 'Shrikhand', label: 'Shrikhand' },
  { name: 'Georgia', label: 'Georgia' },
]

export const newId = () => crypto.randomUUID()

export const DEFAULT_CUT: CutOptions = {
  shape: 'contour', borderMm: 1.25, borderColor: '#ffffff', smoothMm: 0.8, onePiece: true, cornerMm: 2,
}

export const newDoc = (kind: DocKind = 'sticker'): Doc => ({
  id: newId(), name: kind === 'sticker' ? 'My stickers' : 'My photos', kind, background: '#ffffff', items: [],
})

export interface PhotoLayout {
  id: string
  label: string
  build: (kind: DocKind) => Item[]
}

const frame = (x: number, y: number, w: number, h: number, cut: Partial<CutOptions>): ImageItem => ({
  id: newId(), type: 'image', assetId: null, zoom: 1, panX: 0, panY: 0, x, y, w, h, rotation: 0,
  cut: { ...DEFAULT_CUT, shape: 'rect', borderMm: 0, ...cut },
})

function grid(kind: DocKind, columns: number, rows: number): Item[] {
  const { width, height } = SIZES[kind]
  const margin = 3
  const gap = 3
  const w = (width - margin * 2 - gap * (columns - 1)) / columns
  const h = (height - margin * 2 - gap * (rows - 1)) / rows
  return Array.from({ length: columns * rows }, (_, i) =>
    frame(margin + w / 2 + (i % columns) * (w + gap), margin + h / 2 + Math.floor(i / columns) * (h + gap), w, h,
      { shape: kind === 'photo' ? 'none' : 'rect' }))
}

function strips(kind: DocKind): Item[] {
  const { width, height } = SIZES[kind]
  const [margin, gap, pad, photos] = [3, 3, 2.5, 4]
  const w = (width - margin * 2 - gap) / 2
  const h = height - margin * 2
  const photoHeight = (h - pad * (photos + 1)) / photos
  return [0, 1].flatMap((column): Item[] => {
    const x = margin + w / 2 + column * (w + gap)
    const backing: ShapeItem = {
      id: newId(), type: 'shape', shape: 'rounded', color: '#ffffff', x, y: height / 2, w, h, rotation: 0,
      cut: { ...DEFAULT_CUT, shape: kind === 'photo' ? 'none' : 'rect', borderMm: 0 },
    }
    return [backing, ...Array.from({ length: photos }, (_, i) =>
      frame(x, margin + pad + photoHeight / 2 + i * (photoHeight + pad), w - pad * 2, photoHeight, { shape: 'none' }))]
  })
}

export const PHOTO_LAYOUTS: PhotoLayout[] = [
  { id: 'full', label: 'One large', build: (kind) => grid(kind, 1, 1) },
  { id: 'two', label: 'Two', build: (kind) => grid(kind, 1, 2) },
  { id: 'four', label: 'Four', build: (kind) => grid(kind, 2, 2) },
  { id: 'eight', label: 'Eight', build: (kind) => grid(kind, 2, 4) },
  { id: 'strips', label: 'Booth strips', build: strips },
]

export const assetIdsOf = (doc: Doc): string[] => [
  ...new Set([
    ...(doc.backdrop ? [doc.backdrop.assetId] : []),
    ...doc.items.flatMap((item) => (item.type === 'image' ? [item.assetId, item.originalId].filter((id) => id != null) : [])),
  ]),
]
