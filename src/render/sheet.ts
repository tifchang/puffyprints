import encodeJpeg from '@jsquash/jpeg/encode'
import { zipSync } from 'fflate'
import { SIZES, type Doc } from '../editor/model'
import { DEFAULT_CUT_SETTINGS, makePlt, parsePlt, type CutSettings } from '../printer/plt'
import { fromCutter, PAPER, PIXEL_X, PIXEL_Y, RASTER, toPixel } from '../printer/profile'
import { drawBackdrop, renderArt } from './art'
import { drawItem, placedOutlines } from './sticker'

/** How far this machine's cuts land from the print, in mm: right and down are positive. */
export interface Offset { x: number; y: number }

export interface PrintFiles {
  jpeg: Uint8Array
  plt: Uint8Array
  /** The decoded cutter file drawn over the real print image. */
  preview: OffscreenCanvas
  image: OffscreenCanvas
}

/**
 * The offset moves the print, not the blade. The result on paper is the same, and
 * the cutter never travels outside the area it is known to handle.
 */
export function placeOnRaster(context: OffscreenCanvasRenderingContext2D, offset: Offset) {
  context.setTransform(PIXEL_X.scale, 0, 0, PIXEL_Y.scale, PIXEL_X.offset + offset.x * PIXEL_X.scale, PIXEL_Y.offset + offset.y * PIXEL_Y.scale)
}

export function sheetCanvas(background: string): [OffscreenCanvas, OffscreenCanvasRenderingContext2D] {
  const canvas = new OffscreenCanvas(RASTER.width, RASTER.height)
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.imageSmoothingQuality = 'high'
  context.fillStyle = background
  context.fillRect(0, 0, canvas.width, canvas.height)
  return [canvas, context]
}

/** Baseline, full-colour-resolution JPEG: the only kind proven on this machine. */
export async function toPrinterJpeg(canvas: OffscreenCanvas): Promise<Uint8Array> {
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  const data = await encodeJpeg(pixels, { quality: 95, baseline: true, progressive: false, auto_subsample: false, chroma_subsample: 1 })
  return new Uint8Array(data)
}

/** Draw what the cutter file really says, by reading it back. Includes the offset, so it matches the artwork. */
export function drawCuts(image: OffscreenCanvas, plt: Uint8Array, offset: Offset): OffscreenCanvas {
  const preview = new OffscreenCanvas(image.width, image.height)
  const context = preview.getContext('2d')!
  context.drawImage(image, 0, 0)
  context.lineWidth = 3
  context.lineJoin = context.lineCap = 'round'
  for (const { points } of parsePlt(plt)) {
    context.beginPath()
    for (const point of points) {
      const [x, y] = fromCutter(point)
      context.lineTo(...toPixel([x + offset.x, y + offset.y]))
    }
    context.strokeStyle = '#ffffff'
    context.lineWidth = 6
    context.stroke()
    context.strokeStyle = '#d6006f'
    context.lineWidth = 3
    context.stroke()
  }
  return preview
}

/** The print image as it lands on paper, with the blank ends. The image is slightly larger than the printed area. */
export function onPaper(image: OffscreenCanvas): OffscreenCanvas {
  const [w, h] = [PAPER.width * PIXEL_X.scale, (PAPER.height - PAPER.blankTop - PAPER.blankBottom) * PIXEL_Y.scale]
  const paper = new OffscreenCanvas(Math.round(w), Math.round(PAPER.height * PIXEL_Y.scale))
  const context = paper.getContext('2d')!
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, paper.width, paper.height)
  context.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, 0, PAPER.blankTop * PIXEL_Y.scale, w, h)
  return paper
}

export async function buildPrintFiles(doc: Doc, offset: Offset, settings: CutSettings = DEFAULT_CUT_SETTINGS): Promise<PrintFiles> {
  if (doc.kind !== 'sticker') throw new Error('Only 4 x 7 sticker sheets can be sent straight to the machine')
  const plt = makePlt(doc.items.flatMap(placedOutlines), settings)
  const [image, context] = sheetCanvas(doc.background)
  // The correction lines stickers up with the blade. Moving the background too would bare one edge.
  placeOnRaster(context, { x: 0, y: 0 })
  drawBackdrop(context, doc)
  placeOnRaster(context, offset)
  for (const item of doc.items) drawItem(context, item)
  return { jpeg: await toPrinterJpeg(image), plt, image, preview: drawCuts(image, plt, offset) }
}

const png = async (canvas: OffscreenCanvas) => withDpi(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()))

/** Write 300 DPI into a PNG, so other apps open it at its real size. */
export function withDpi(data: Uint8Array, dpi = 300): Uint8Array {
  const chunk = new Uint8Array(21)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, 9)
  chunk.set(new TextEncoder().encode('pHYs'), 4)
  view.setUint32(8, Math.round(dpi / 0.0254))
  view.setUint32(12, Math.round(dpi / 0.0254))
  chunk[16] = 1
  let crc = ~0
  for (const byte of chunk.subarray(4, 17)) {
    crc ^= byte
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  view.setUint32(17, ~crc >>> 0)
  const afterHeader = 33
  const out = new Uint8Array(data.length + chunk.length)
  out.set(data.subarray(0, afterHeader))
  out.set(chunk, afterHeader)
  out.set(data.subarray(afterHeader), afterHeader + chunk.length)
  return out
}

/** The whole page as one picture, for 4 x 6 photo paper through Design Space. */
export async function exportPage(doc: Doc): Promise<Blob> {
  const { width, height } = SIZES[doc.kind]
  const scale = 300 / 25.4
  const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale))
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.fillStyle = doc.background
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.scale(canvas.width / width, canvas.height / height)
  drawBackdrop(context, doc)
  for (const item of doc.items) drawItem(context, item)
  return new Blob([(await png(canvas)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
}

/** One transparent picture per sticker. Borders are left off because Design Space adds its own. */
export async function exportForDesignSpace(doc: Doc): Promise<Blob> {
  const files: Record<string, Uint8Array> = {}
  const { width, height } = SIZES[doc.kind]
  const sheetScale = 300 / 25.4
  for (const [i, item] of doc.items.entries()) {
    files[`sticker-${String(i + 1).padStart(2, '0')}.png`] = await png(renderArt(item, sheetScale, 0))
  }
  const page = new OffscreenCanvas(Math.round(width * sheetScale), Math.round(height * sheetScale))
  const context = page.getContext('2d')!
  context.fillStyle = doc.background
  context.fillRect(0, 0, page.width, page.height)
  context.imageSmoothingQuality = 'high'
  context.scale(sheetScale, sheetScale)
  drawBackdrop(context, doc)
  for (const item of doc.items) drawItem(context, item)
  files['layout-reference.png'] = await png(page)
  return new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}
