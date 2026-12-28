import { boundsOf, gapBetween } from '../cut/outline'
import { placeBackdrop, printDpi } from '../render/art'
import { makeSticker, placedBounds, placedOutlines } from '../render/sticker'
import { SIZES, type Doc, type Item } from './model'

export interface Check {
  level: 'stop' | 'warn'
  message: string
  itemIds: string[]
}

export const SAFE_MARGIN_MM = 2
export const MIN_GAP_MM = 1
const [SMALL_MM, TINY_MM] = [15, 5]
const LOW_DPI = 200

export function checkDoc(doc: Doc): Check[] {
  const checks: Check[] = []
  const add = (level: Check['level'], message: string, items: Item[]) => {
    if (items.length) checks.push({ level, message, itemIds: items.map(({ id }) => id) })
  }
  const { width, height } = SIZES[doc.kind]
  const outlines = new Map(doc.items.map((item) => [item.id, placedOutlines(item)]))
  const cut = doc.items.filter((item) => item.cut.shape !== 'none')
  const isEmptyFrame = (item: Item) => item.type === 'image' && !item.assetId
  const traced = cut.filter((item) => outlines.get(item.id)!.length)

  add('stop', 'Empty photo frame. Drop a picture in or delete it.', doc.items.filter(isEmptyFrame))
  add('stop', 'Nothing to cut around. The artwork is blank or too small.', cut.filter((item) => !isEmptyFrame(item) && !outlines.get(item.id)!.length))
  if (doc.kind === 'sticker' && doc.items.length && !traced.length && !doc.items.some(isEmptyFrame)) {
    checks.push({ level: 'stop', message: 'No cut lines. Give at least one item a cut shape.', itemIds: [] })
  }

  // The machine rejects cuts beyond the sheet; the margin allows for feeding drift.
  const past = (item: Item, margin: number) => {
    const { left, top, right, bottom } = boundsOf(outlines.get(item.id)!)
    const slack = 0.05
    return left < margin - slack || top < margin - slack || right > width - margin + slack || bottom > height - margin + slack
  }
  add('stop', 'The cut line goes past the safe area.', traced.filter((item) => past(item, SAFE_MARGIN_MM)))

  const touching = new Set<Item>()
  const close = new Set<Item>()
  traced.forEach((a, i) => {
    for (const b of traced.slice(i + 1)) {
      let gap = Infinity
      for (const pa of outlines.get(a.id)!) for (const pb of outlines.get(b.id)!) gap = Math.min(gap, gapBetween(pa, pb, MIN_GAP_MM))
      if (gap === 0) [a, b].forEach((item) => touching.add(item))
      else if (gap < MIN_GAP_MM) [a, b].forEach((item) => close.add(item))
    }
  })
  add('stop', 'Cut lines overlap. Move these apart, or set the item on top to "Print only".', [...touching])
  add('warn', `Less than ${MIN_GAP_MM} mm between stickers. They may lift when you peel.`, [...close].filter((item) => !touching.has(item)))

  const size = (item: Item) => {
    const smallest = Math.min(...outlines.get(item.id)!.map((path) => {
      const { left, top, right, bottom } = boundsOf([path])
      return Math.max(right - left, bottom - top)
    }))
    return smallest
  }
  add('stop', `Smaller than ${TINY_MM} mm, which is too small to cut.`, traced.filter((item) => size(item) < TINY_MM))
  add('warn', `Smaller than ${SMALL_MM} mm. Tiny stickers are hard to peel.`, traced.filter((item) => size(item) >= TINY_MM && size(item) < SMALL_MM))
  add('warn', 'Has thin parts that may tear. A wider border helps.', traced.filter((item) => item.cut.shape === 'contour' && makeSticker(item).thin))
  add('warn', 'Will be cut as separate pieces. Use a wider border or "Keep as one sticker" to join them.', traced.filter((item) => outlines.get(item.id)!.length > 1))
  const soft = doc.items.filter((item) => (printDpi(item) ?? Infinity) < LOW_DPI)
  const lowest = Math.round(Math.min(...soft.map((item) => printDpi(item)!)))
  add('warn', `Prints at ${lowest} DPI at this size and may look soft. Make it smaller or use a picture with more pixels.`, soft)

  // A file's own DPI label says nothing about how far it is stretched here, so show the real numbers.
  const backdrop = placeBackdrop(doc)
  if (backdrop && backdrop.dpi < LOW_DPI) {
    const { bitmap, dpi, w, h } = backdrop
    const needed = [w, h].map((mm) => Math.ceil((mm / 25.4) * LOW_DPI * doc.backdrop!.zoom)).join(' × ')
    checks.push({
      level: 'warn', itemIds: [],
      message: `The background is ${bitmap.width} × ${bitmap.height} pixels, which prints at ${Math.round(dpi)} DPI across the whole sheet. It may look slightly soft. ${needed} pixels or more would be sharper.`,
    })
  }

  if (doc.kind === 'photo') {
    add('warn', 'Hangs off the page.', doc.items.filter((item) => {
      const { left, top, right, bottom } = placedBounds(item)
      return left < -0.1 || top < -0.1 || right > width + 0.1 || bottom > height + 0.1
    }))
  }
  return checks.sort((a, b) => Number(a.level === 'warn') - Number(b.level === 'warn'))
}
