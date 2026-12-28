import { create } from 'zustand'
import { contains } from '../cut/outline'
import { removeBackground } from '../cut/pixels'
import { measureText } from '../render/art'
import { placedOutlines } from '../render/sticker'
import { Packer } from './arrange'
import { getAsset, importImage, loadAssetsFor, saveDoc, storeCanvas } from './assets'
import { SAFE_MARGIN_MM } from './checks'
import { DEFAULT_CUT, FONTS, newDoc, newId, SIZES, type CutOptions, type Doc, type ImageItem, type Item, type ShapeName, type TextItem } from './model'

const HISTORY = 100
/** Slider drags within this window become one undo step. */
const MERGE_MS = 900
const ARRANGE_GAP_MM = 1.5

interface EditorState {
  doc: Doc
  selection: string[]
  past: Doc[]
  future: Doc[]
  showCuts: boolean
  notice: string | null
  busy: string | null
}

export const useEditor = create<EditorState>(() => ({
  doc: newDoc(), selection: [], past: [], future: [], showCuts: true, notice: null, busy: null,
}))

const { getState: get, setState: set } = useEditor
let lastMerge = { key: '', at: 0 }

export const say = (notice: string | null) => set({ notice })

export function change(update: (doc: Doc) => Doc, mergeKey = '') {
  const { doc, past } = get()
  const next = update(doc)
  if (next === doc) return
  const now = Date.now()
  const merge = mergeKey !== '' && mergeKey === lastMerge.key && now - lastMerge.at < MERGE_MS
  lastMerge = { key: mergeKey, at: now }
  set({ doc: next, past: merge ? past : [...past, doc].slice(-HISTORY), future: [] })
}

function step(from: 'past' | 'future', to: 'past' | 'future') {
  const state = get()
  const doc = state[from].at(-1)
  if (!doc) return
  lastMerge = { key: '', at: 0 }
  const ids = new Set(doc.items.map(({ id }) => id))
  set({ doc, [from]: state[from].slice(0, -1), [to]: [...state[to], state.doc], selection: state.selection.filter((id) => ids.has(id)) })
}
export const undo = () => step('past', 'future')
export const redo = () => step('future', 'past')

export const select = (selection: string[]) => set({ selection })
export const toggleCuts = () => set({ showCuts: !get().showCuts })

export async function openDoc(doc: Doc) {
  const missing = await loadAssetsFor(doc)
  set({ doc, selection: [], past: [], future: [], notice: missing.length ? `${missing.length} picture(s) in this sheet could not be found.` : null })
}

export function updateItems(ids: string[], update: (item: Item) => Item, mergeKey = '') {
  change((doc) => ({ ...doc, items: doc.items.map((item) => (ids.includes(item.id) ? update(item) : item)) }), mergeKey && `${mergeKey}:${ids}`)
}

export const updateCut = (ids: string[], cut: Partial<CutOptions>) =>
  updateItems(ids, (item) => ({ ...item, cut: { ...item.cut, ...cut } }), `cut:${Object.keys(cut)}`)

const pieceOf = (item: Item) => ({
  // Copies share a stamp, so filling a sheet stays quick.
  id: JSON.stringify([item.type === 'image' ? item.assetId : item.type, item.w, item.h, item.rotation, item.cut, 'text' in item ? item.text : 'shape' in item ? item.shape : '']),
  outlines: placedOutlines({ ...item, x: 0, y: 0 }),
})

const packer = (doc: Doc) => new Packer({ ...SIZES[doc.kind], margin: SAFE_MARGIN_MM, gap: ARRANGE_GAP_MM })

function insert(item: Item, at?: { x: number; y: number }) {
  const { doc } = get()
  const { width, height } = SIZES[doc.kind]
  let spot = at
  if (!spot) {
    const space = packer(doc)
    for (const other of doc.items) if (other.cut.shape !== 'none') space.block(pieceOf(other), other.x, other.y)
    spot = space.place(pieceOf(item)) ?? { x: width / 2, y: height / 2 }
  }
  change((current) => ({ ...current, items: [...current.items, { ...item, ...spot }] }))
  select([item.id])
}

const base = (kind: Doc['kind'], w: number, h: number) => ({
  id: newId(), x: 0, y: 0, w, h, rotation: 0,
  cut: { ...DEFAULT_CUT, shape: kind === 'photo' ? ('none' as const) : DEFAULT_CUT.shape },
})

export async function addFiles(files: Iterable<File>, at?: { x: number; y: number }) {
  const list = [...files].filter((file) => file.type.startsWith('image/'))
  if (!list.length) return say('Those files are not pictures. Use PNG, JPG, SVG or WebP.')
  set({ busy: list.length > 1 ? `Adding ${list.length} pictures` : 'Adding picture' })
  const problems: string[] = []
  for (const file of list) {
    try {
      const asset = await importImage(file, file.name)
      const { doc, selection } = get()
      const empty = (item: Item): item is ImageItem => item.type === 'image' && !item.assetId
      const under = at && doc.items.findLast((item) => empty(item) && Math.abs(item.x - at.x) < item.w / 2 && Math.abs(item.y - at.y) < item.h / 2)
      const frame = under ?? doc.items.find((item) => empty(item) && selection.includes(item.id)) ?? (at ? undefined : doc.items.find(empty))
      if (frame) {
        updateItems([frame.id], (item) => ({ ...item, assetId: asset.id }) as ImageItem)
        select([frame.id])
        continue
      }
      const longest = Math.min(45, (Math.max(asset.width, asset.height) / 300) * 25.4 * 1.5)
      const scale = Math.max(longest, 18) / Math.max(asset.width, asset.height)
      const item: ImageItem = { ...base(doc.kind, asset.width * scale, asset.height * scale), type: 'image', assetId: asset.id, zoom: 1, panX: 0, panY: 0 }
      if (asset.opaque && doc.kind === 'sticker') item.cut = { ...item.cut, shape: 'rect' }
      insert(item, list.length === 1 ? at : undefined)
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  set({ busy: null, notice: problems.length ? problems.join(' ') : null })
}

/** Zoom and position start fresh, because they belonged to the previous picture. */
const backdropOf = (assetId: string) => ({ assetId, zoom: 1, panX: 0, panY: 0 })

export async function setBackdrop(file: File) {
  set({ busy: 'Adding background' })
  try {
    const asset = await importImage(file, file.name)
    change((doc) => ({ ...doc, backdrop: backdropOf(asset.id) }))
    // Its controls are shown with the sheet's, when nothing is selected.
    set({ busy: null, notice: null, selection: [] })
  } catch (error) {
    set({ busy: null, notice: error instanceof Error ? error.message : String(error) })
  }
}

/** Turn a picture that is already on the sheet into its background. */
export function makeBackdrop(item: ImageItem) {
  const { assetId } = item
  if (!assetId) return
  change((doc) => ({ ...doc, backdrop: backdropOf(assetId), items: doc.items.filter(({ id }) => id !== item.id) }))
  select([])
}

/** Returns false when the paste should be left to the browser, such as text going into a text box. */
export function pastePictures(clipboard: DataTransfer | null, intoTextBox: boolean): boolean {
  if (intoTextBox && clipboard?.types.includes('text/plain')) return false
  const files = [...(clipboard?.files ?? [])]
  if (files.length) {
    // Browsers call every copied picture "image.png", which would be confusing in messages.
    void addFiles(files.map((file) => (file.name === 'image.png' ? new File([file], 'Pasted picture', { type: file.type }) : file)))
    return true
  }
  if (intoTextBox) return false
  say('There is no picture to paste. Copy the picture itself, not its link, then paste again.')
  return true
}

export async function replacePicture(id: string, file: File) {
  try {
    const asset = await importImage(file, file.name)
    updateItems([id], (item) => (item.type === 'image' ? { ...item, assetId: asset.id, originalId: undefined, zoom: 1, panX: 0, panY: 0 } : item))
  } catch (error) {
    say(error instanceof Error ? error.message : String(error))
  }
}

export function addText() {
  const { doc } = get()
  const text = { text: 'Hello!', font: FONTS[1].name, bold: false }
  const { width, height } = measureText(text)
  insert({ ...base(doc.kind, 42, (42 * height) / width), type: 'text', ...text, color: '#d6006f' })
}

export function addShape(shape: ShapeName) {
  const { doc } = get()
  const size = shape === 'rounded' || shape === 'speech' ? [36, 24] : [28, 28]
  insert({ ...base(doc.kind, size[0], size[1]), type: 'shape', shape, color: '#00a0dc' })
}

/** Change wording or font while keeping the letters the same size. */
export function updateText(id: string, patch: Partial<Pick<TextItem, 'text' | 'font' | 'bold' | 'color'>>) {
  updateItems([id], (item) => {
    if (item.type !== 'text') return item
    const next = { ...item, ...patch }
    const scale = item.h / measureText(item).height
    const size = measureText(next)
    return { ...next, w: Math.max(2, size.width * scale), h: Math.max(2, size.height * scale) }
  }, 'text')
}

export function removeSelected() {
  const { selection } = get()
  if (!selection.length) return
  change((doc) => ({ ...doc, items: doc.items.filter(({ id }) => !selection.includes(id)) }))
  select([])
}

export function duplicateSelected() {
  const { doc, selection } = get()
  const copies: string[] = []
  for (const item of doc.items.filter(({ id }) => selection.includes(id))) {
    const copy = { ...item, id: newId() }
    insert(copy)
    copies.push(copy.id)
  }
  if (copies.length) select(copies)
}

export function nudge(dx: number, dy: number) {
  const { selection } = get()
  if (selection.length) updateItems(selection, (item) => ({ ...item, x: item.x + dx, y: item.y + dy }), 'nudge')
}

export function reorder(direction: 'front' | 'back') {
  const { selection } = get()
  change((doc) => {
    const moving = doc.items.filter(({ id }) => selection.includes(id))
    const rest = doc.items.filter(({ id }) => !selection.includes(id))
    return { ...doc, items: direction === 'front' ? [...rest, ...moving] : [...moving, ...rest] }
  })
}

/** Print-only items sitting on a sticker, such as photos on a booth strip, belong to it. */
function ridersOf(doc: Doc): Map<string, Item[]> {
  const riders = new Map<string, Item[]>()
  doc.items.forEach((item, i) => {
    if (item.cut.shape !== 'none') return
    const carrier = doc.items.slice(0, i).findLast((below) => placedOutlines(below).some((path) => contains(path, [item.x, item.y])))
    if (carrier) riders.set(carrier.id, [...(riders.get(carrier.id) ?? []), item])
  })
  return riders
}

export function arrangeAll() {
  const { doc } = get()
  const space = packer(doc)
  const sized = doc.items.filter((item) => item.cut.shape !== 'none').map((item) => ({ item, piece: pieceOf(item) })).filter(({ piece }) => piece.outlines.length)
  sized.sort((a, b) => b.item.w * b.item.h - a.item.w * a.item.h)
  const spots = new Map(sized.flatMap(({ item, piece }) => {
    const spot = space.place(piece)
    return spot ? [[item.id, spot] as const] : []
  }))
  const moves = new Map<string, { x: number; y: number }>()
  const riders = ridersOf(doc)
  for (const { item } of sized) {
    const spot = spots.get(item.id)
    if (!spot) continue
    moves.set(item.id, spot)
    for (const rider of riders.get(item.id) ?? []) moves.set(rider.id, { x: rider.x + spot.x - item.x, y: rider.y + spot.y - item.y })
  }
  change((current) => ({ ...current, items: current.items.map((item) => ({ ...item, ...moves.get(item.id) })) }))
  const left = sized.length - spots.size
  say(left ? `${left} sticker${left > 1 ? 's do' : ' does'} not fit. Make some smaller or remove a few.` : null)
}

/** Repeat the selected stickers, or everything, until the sheet is full. */
export function fillSheet() {
  const { doc, selection } = get()
  const sources = doc.items.filter((item) => item.cut.shape !== 'none' && (!selection.length || selection.includes(item.id)))
  const space = packer(doc)
  for (const item of doc.items) if (item.cut.shape !== 'none') space.block(pieceOf(item), item.x, item.y)
  const riders = ridersOf(doc)
  const added: Item[] = []
  let copies = 0
  let open = sources.map((item) => ({ item, piece: pieceOf(item) })).filter(({ piece }) => piece.outlines.length)
  while (open.length && copies < 200) {
    open = open.filter(({ item, piece }) => {
      const spot = space.place(piece)
      if (spot) {
        copies++
        added.push({ ...item, ...spot, id: newId() })
        for (const rider of riders.get(item.id) ?? []) added.push({ ...rider, id: newId(), x: rider.x + spot.x - item.x, y: rider.y + spot.y - item.y })
      }
      return spot !== null
    })
  }
  if (added.length) change((current) => ({ ...current, items: [...current.items, ...added] }))
  say(copies ? `Added ${copies} ${copies === 1 ? 'copy' : 'copies'}.` : 'There is no room for another copy.')
}

export async function cutOutBackground(id: string, tolerance: number) {
  const item = get().doc.items.find((candidate) => candidate.id === id)
  if (item?.type !== 'image') return
  const originalId = item.originalId ?? item.assetId
  const source = getAsset(originalId)
  const current = getAsset(item.assetId)
  if (!source || !current || !originalId) return
  set({ busy: 'Removing background' })
  // Let the message appear before the heavy work starts.
  await new Promise((resolve) => setTimeout(resolve, 30))
  try {
    const { width, height, name } = source.asset
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(source.bitmap, 0, 0)
    const result = removeBackground(context.getImageData(0, 0, width, height), tolerance)
    context.putImageData(new ImageData(result.data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
    const asset = await storeCanvas(canvas, name)
    const scale = Math.max(item.w / current.asset.width, item.h / current.asset.height)
    updateItems([id], (now) => ({
      ...now, assetId: asset.id, originalId, zoom: 1, panX: 0, panY: 0, w: asset.width * scale, h: asset.height * scale,
      cut: { ...now.cut, shape: now.cut.shape === 'none' ? 'none' : 'contour' },
    }) as ImageItem, 'background')
    set({ busy: null })
  } catch {
    set({ busy: null, notice: 'That removed the whole picture. Try a lower strength.' })
  }
}

export function restoreBackground(id: string) {
  updateItems([id], (item) => {
    const original = item.type === 'image' ? getAsset(item.originalId ?? null) : undefined
    const current = item.type === 'image' ? getAsset(item.assetId) : undefined
    if (item.type !== 'image' || !original || !current) return item
    const { width, height } = original.asset
    // The cutout was trimmed, so go back by scale rather than by width.
    const scale = item.w / current.asset.width
    return { ...item, assetId: original.asset.id, originalId: undefined, w: width * scale, h: height * scale, cut: { ...item.cut, shape: item.cut.shape === 'none' ? 'none' : 'rect' } }
  })
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
useEditor.subscribe((state, before) => {
  if (state.doc === before.doc) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveDoc(state.doc).catch(() => say('This browser could not save your sheet. Use "Save a copy" to keep it.'))
  }, 500)
})
