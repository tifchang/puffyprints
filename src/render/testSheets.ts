import { rectangleOutline, placePath } from '../cut/outline'
import { makePlt, type CutSettings } from '../printer/plt'
import type { Path } from '../printer/profile'
import { drawCuts, placeOnRaster, sheetCanvas, toPrinterJpeg, type Offset, type PrintFiles } from './sheet'

const INK = '#221f47'
const ZERO = '#d6006f'

async function finish(image: OffscreenCanvas, paths: Path[], offset: Offset, settings: CutSettings): Promise<PrintFiles> {
  const plt = makePlt(paths, settings)
  return { image, plt, jpeg: await toPrinterJpeg(image), preview: drawCuts(image, plt, offset) }
}

function write(context: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, size: number, align: CanvasTextAlign = 'center') {
  context.font = `600 ${size}px "Gabarito Variable", sans-serif`
  context.fillStyle = INK
  context.textAlign = align
  context.textBaseline = 'middle'
  context.fillText(text, x, y)
}

/**
 * Squares with a printed scale across the right and bottom edges. Wherever the
 * cut crosses the scale is how far off it is.
 */
export async function alignmentSheet(offset: Offset, settings: CutSettings): Promise<PrintFiles> {
  const [image, context] = sheetCanvas('#ffffff')
  placeOnRaster(context, offset)
  const size = 26
  const centres = [[24, 38], [70, 85], [24, 132]] as const
  for (const [cx, cy] of centres) {
    const [right, bottom] = [cx + size / 2, cy + size / 2]
    for (let step = -4; step <= 4; step++) {
      const mm = step / 2
      const whole = Number.isInteger(mm)
      const reach = step === 0 ? 7 : whole ? 5 : 3
      context.strokeStyle = step === 0 ? ZERO : INK
      context.lineWidth = step === 0 ? 0.18 : 0.12
      context.beginPath()
      context.moveTo(right + mm, cy - reach)
      context.lineTo(right + mm, cy + reach)
      context.moveTo(cx - reach, bottom + mm)
      context.lineTo(cx + reach, bottom + mm)
      context.stroke()
    }
    write(context, '-2', right - 2, cy - 7, 2)
    write(context, '+2', right + 2, cy - 7, 2)
    write(context, '-2', cx - 7.5, bottom - 2, 2)
    write(context, '+2', cx - 7.5, bottom + 2, 2)
  }
  write(context, 'Alignment sheet', 48, 10, 5)
  write(context, 'Read where each cut crosses the scale. Pink is zero.', 48, 16, 2.8)
  const square = rectangleOutline(size, size, 0, 0)
  return finish(image, centres.map(([x, y]) => placePath(square, x, y, 0)), offset, settings)
}
