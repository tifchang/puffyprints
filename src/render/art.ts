/** Draws one item's artwork. Every picture of a sticker in the app starts here. */
import { getAsset } from '../editor/assets'
import { SIZES, type Doc, type ImageItem, type Item, type ShapeName, type TextItem } from '../editor/model'

type Context = OffscreenCanvasRenderingContext2D

const LINE_HEIGHT = 1.15

export function measureText(item: Pick<TextItem, 'text' | 'font' | 'bold'>) {
  const context = new OffscreenCanvas(1, 1).getContext('2d')!
  context.font = fontFor(item, 100)
  context.textAlign = 'center'
  const lines = item.text.split('\n')
  let [left, right] = [0, 0]
  const boxes = lines.map((line) => context.measureText(line || ' '))
  for (const box of boxes) {
    left = Math.max(left, box.actualBoundingBoxLeft)
    right = Math.max(right, box.actualBoundingBoxRight)
  }
  const ascent = boxes[0].actualBoundingBoxAscent
  const descent = Math.max(0, boxes[boxes.length - 1].actualBoundingBoxDescent)
  // Centred text measures outward from its middle, so use the wider side.
  const width = Math.max(1, 2 * Math.max(left, right))
  return { lines, ascent, width, height: Math.max(1, ascent + descent + (lines.length - 1) * 100 * LINE_HEIGHT) }
}

function fontFor({ font, bold }: Pick<TextItem, 'font' | 'bold'>, size: number) {
  return `${bold ? 700 : 400} ${size}px "${font}", sans-serif`
}

function drawText(context: Context, item: TextItem) {
  const { lines, ascent, width, height } = measureText(item)
  context.save()
  context.scale(item.w / width, item.h / height)
  context.font = fontFor(item, 100)
  context.textAlign = 'center'
  context.fillStyle = item.color
  lines.forEach((line, i) => context.fillText(line, width / 2, ascent + i * 100 * LINE_HEIGHT))
  context.restore()
}

export function shapePath(shape: ShapeName, w: number, h: number): Path2D {
  const path = new Path2D()
  if (shape === 'circle') path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
  if (shape === 'rounded') path.roundRect(0, 0, w, h, Math.min(w, h) * 0.06)
  if (shape === 'heart') {
    path.moveTo(w / 2, h)
    path.bezierCurveTo(w * 0.12, h * 0.68, 0, h * 0.48, 0, h * 0.28)
    path.bezierCurveTo(0, h * -0.04, w * 0.38, h * -0.1, w / 2, h * 0.2)
    path.bezierCurveTo(w * 0.62, h * -0.1, w, h * -0.04, w, h * 0.28)
    path.bezierCurveTo(w, h * 0.48, w * 0.88, h * 0.68, w / 2, h)
  }
  if (shape === 'star' || shape === 'burst') {
    const [points, inner] = shape === 'star' ? [5, 0.5] : [14, 0.82]
    for (let i = 0; i < points * 2; i++) {
      const radius = i % 2 ? inner : 1
      const angle = (i * Math.PI) / points - Math.PI / 2
      path.lineTo(w / 2 + (Math.cos(angle) * radius * w) / 2, h / 2 + (Math.sin(angle) * radius * h) / 2)
    }
    path.closePath()
  }
  if (shape === 'speech') {
    path.roundRect(0, 0, w, h * 0.78, Math.min(w, h) * 0.2)
    path.moveTo(w * 0.2, h * 0.7)
    path.lineTo(w * 0.18, h)
    path.lineTo(w * 0.46, h * 0.74)
    path.closePath()
  }
  return path
}

/** The part of a picture that fills the frame without stretching. */
export function cropFor(item: Pick<ImageItem, 'w' | 'h' | 'zoom' | 'panX' | 'panY'>, width: number, height: number) {
  const scale = Math.max(item.w / width, item.h / height) * Math.max(1, item.zoom)
  const [sw, sh] = [item.w / scale, item.h / scale]
  return { sx: ((width - sw) / 2) * (1 + item.panX), sy: ((height - sh) / 2) * (1 + item.panY), sw, sh }
}

export function printDpi(item: Item): number | null {
  const entry = item.type === 'image' ? getAsset(item.assetId) : undefined
  if (!entry || item.type !== 'image') return null
  return (cropFor(item, entry.asset.width, entry.asset.height).sw / item.w) * 25.4
}

/** Sticker sheets print about this far past the design area, and the background has to reach that edge too. */
const BACKDROP_BLEED_MM = 5

/** Where the background picture goes, in sheet millimetres, and which part of it shows. */
export function placeBackdrop(doc: Doc) {
  const entry = doc.backdrop && getAsset(doc.backdrop.assetId)
  if (!doc.backdrop || !entry) return null
  const bleed = doc.kind === 'sticker' ? BACKDROP_BLEED_MM : 0
  const [w, h] = [SIZES[doc.kind].width + bleed * 2, SIZES[doc.kind].height + bleed * 2]
  const crop = cropFor({ ...doc.backdrop, w, h }, entry.asset.width, entry.asset.height)
  return { bitmap: entry.bitmap, crop, x: -bleed, y: -bleed, w, h, dpi: (crop.sw / w) * 25.4 }
}

export function drawBackdrop(context: Context, doc: Doc) {
  const placed = placeBackdrop(doc)
  if (!placed) return
  const { bitmap, crop: { sx, sy, sw, sh }, x, y, w, h } = placed
  context.drawImage(bitmap, sx, sy, sw, sh, x, y, w, h)
}

/** Artwork only: no border, no rotation, with an empty margin around it. */
export function renderArt(item: Item, pxPerMm: number, marginMm: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(Math.max(1, Math.ceil((item.w + marginMm * 2) * pxPerMm)), Math.max(1, Math.ceil((item.h + marginMm * 2) * pxPerMm)))
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.imageSmoothingQuality = 'high'
  context.scale(pxPerMm, pxPerMm)
  context.translate(marginMm, marginMm)
  // Rectangle and circle cuts crop the art; contour cuts follow it.
  if (item.cut.shape === 'rect' && item.cut.cornerMm > 0) {
    const clip = new Path2D()
    clip.roundRect(0, 0, item.w, item.h, Math.min(item.cut.cornerMm, item.w / 2, item.h / 2))
    context.clip(clip)
  } else if (item.cut.shape === 'ellipse') {
    context.clip(shapePath('circle', item.w, item.h))
  }
  if (item.type === 'text') drawText(context, item)
  else if (item.type === 'shape') {
    context.fillStyle = item.color
    context.fill(shapePath(item.shape, item.w, item.h))
  } else {
    const entry = getAsset(item.assetId)
    if (entry) {
      const { sx, sy, sw, sh } = cropFor(item, entry.asset.width, entry.asset.height)
      context.drawImage(entry.bitmap, sx, sy, sw, sh, 0, 0, item.w, item.h)
    }
  }
  return canvas
}
