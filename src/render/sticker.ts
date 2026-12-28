import { boundsOf, ellipseOutline, marginFor, outlineFromAlpha, placePath, rectangleOutline, TRACE_PX_PER_MM } from '../cut/outline'
import { addBleed } from '../cut/pixels'
import { getAsset } from '../editor/assets'
import type { Item } from '../editor/model'
import type { Path } from '../printer/profile'
import { renderArt } from './art'

/** Ink printed past the cut line, so a slightly misplaced cut never shows bare paper. */
export const BLEED_MM = 0.7
/** Just above the printer's 11.8 px/mm. */
const ART_PX_PER_MM = 16

/** A finished sticker, positioned relative to its centre and not yet rotated. */
export interface Sticker {
  /** Border, bleed and artwork together. */
  image: OffscreenCanvas
  /** Size of the image on the sheet. The item's centre is the image's centre. */
  widthMm: number
  heightMm: number
  /** Empty space on the left and top, before the artwork starts. */
  marginMm: number
  outlines: Path[]
  specksIgnored: number
  thin: boolean
}

const cache = new Map<string, Sticker>()
const CACHE_LIMIT = 150

/** Position and rotation do not change how a sticker looks. */
function cacheKey(item: Item): string {
  const { id: _id, x: _x, y: _y, rotation: _rotation, ...look } = item
  return JSON.stringify([look, item.type === 'image' && !!getAsset(item.assetId)])
}

export function clearStickerCache() {
  cache.clear()
}

export function makeSticker(item: Item): Sticker {
  const key = cacheKey(item)
  const known = cache.get(key)
  if (known) {
    cache.delete(key)
    cache.set(key, known)
    return known
  }
  const sticker = build(item)
  cache.set(key, sticker)
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  return sticker
}

function build(item: Item): Sticker {
  const { cut, w, h } = item
  const empty = item.type === 'image' && !getAsset(item.assetId)
  const margin = cut.shape === 'none' || empty ? 0 : marginFor(cut)
  const art = renderArt(item, ART_PX_PER_MM, margin)
  const [widthMm, heightMm] = [art.width / ART_PX_PER_MM, art.height / ART_PX_PER_MM]
  const base = { widthMm, heightMm, marginMm: margin, specksIgnored: 0, thin: false }
  if (cut.shape === 'none' || empty) return { ...base, image: art, outlines: [] }

  let outlines: Path[]
  let notes = { specksIgnored: 0, thin: false }
  if (cut.shape === 'contour') {
    const trace = renderArt(item, TRACE_PX_PER_MM, margin)
    const { data } = trace.getContext('2d')!.getImageData(0, 0, trace.width, trace.height)
    const alpha = new Uint8Array(trace.width * trace.height)
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3]
    const { paths, ...found } = outlineFromAlpha(alpha, trace.width, trace.height, cut)
    notes = found
    outlines = paths.map((path) => path.map(([x, y]) => [x - margin - w / 2, y - margin - h / 2] as const))
  } else {
    outlines = [cut.shape === 'rect' ? rectangleOutline(w, h, cut.cornerMm, cut.borderMm) : ellipseOutline(w, h, cut.borderMm)]
  }

  const image = new OffscreenCanvas(art.width, art.height)
  const context = image.getContext('2d')!
  // The canvas is rounded up to whole pixels; keep the item's centre exact.
  const centre = [(margin + w / 2) * ART_PX_PER_MM, (margin + h / 2) * ART_PX_PER_MM] as const
  const shape = new Path2D()
  for (const path of outlines) {
    path.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)))
    shape.closePath()
  }
  // A solid base inside the cut, so nothing behind the sticker shows through gaps in the artwork.
  context.save()
  context.translate(...centre)
  context.scale(ART_PX_PER_MM, ART_PX_PER_MM)
  context.fillStyle = context.strokeStyle = cut.borderColor
  // With no border, stay just inside the stretched artwork so the base does not peek out as a rim.
  context.lineWidth = BLEED_MM * 2 - (cut.borderMm > 0 ? 0 : 0.2)
  context.lineJoin = 'round'
  context.fill(shape)
  context.stroke(shape)
  context.restore()
  if (cut.borderMm > 0) {
    context.drawImage(art, 0, 0)
  } else {
    const pixels = art.getContext('2d')!.getImageData(0, 0, art.width, art.height)
    const bled = addBleed(pixels, BLEED_MM * ART_PX_PER_MM)
    const layer = new OffscreenCanvas(art.width, art.height)
    layer.getContext('2d')!.putImageData(new ImageData(bled.data as Uint8ClampedArray<ArrayBuffer>, bled.width, bled.height), 0, 0)
    context.drawImage(layer, 0, 0)
  }
  return { ...base, ...notes, image, outlines }
}

export const placedOutlines = (item: Item): Path[] =>
  makeSticker(item).outlines.map((path) => placePath(path, item.x, item.y, item.rotation))

/** The space an item takes on the sheet: its cut lines, or its frame when it is not cut. */
export function placedBounds(item: Item) {
  const outlines = placedOutlines(item)
  return boundsOf(outlines.length ? outlines : [placePath(rectangleOutline(item.w, item.h, 0, 0), item.x, item.y, item.rotation)])
}

/** Draw at true position on a context already scaled to sheet millimetres. */
export function drawItem(context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, item: Item) {
  const { image, widthMm, heightMm, marginMm } = makeSticker(item)
  context.save()
  context.translate(item.x, item.y)
  context.rotate((item.rotation * Math.PI) / 180)
  context.drawImage(image, -item.w / 2 - marginMm, -item.h / 2 - marginMm, widthMm, heightMm)
  context.restore()
}
