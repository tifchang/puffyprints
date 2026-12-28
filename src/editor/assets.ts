/** Pictures and saved work, kept in this browser only. */
import { assetIdsOf, type Doc } from './model'

export interface Asset {
  id: string
  name: string
  blob: Blob
  width: number
  height: number
  /** False when the picture has see-through areas to trace. */
  opaque: boolean
}

const loaded = new Map<string, { asset: Asset; bitmap: ImageBitmap }>()
/** Longest side kept, enough for a full sheet at 300 DPI with room to zoom. */
const MAX_SIDE = 4096

let database: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    // The app's first name. Changing it would hide sheets that are already saved.
    const request = indexedDB.open('sticker-studio', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('assets', { keyPath: 'id' })
      request.result.createObjectStore('docs', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return database
}

async function run<T>(store: 'assets' | 'docs', mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await db()).transaction(store, mode)
  const request = act(transaction.objectStore(store))
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = transaction.onabort = () => reject(transaction.error)
  })
}

export const saveDoc = (doc: Doc) => run('docs', 'readwrite', (store) => store.put({ ...doc, savedAt: Date.now() }))
export const deleteDoc = (id: string) => run('docs', 'readwrite', (store) => store.delete(id))
export async function listDocs(): Promise<(Doc & { savedAt: number })[]> {
  const docs = (await run('docs', 'readonly', (store) => store.getAll())) as (Doc & { savedAt: number })[]
  return docs.sort((a, b) => b.savedAt - a.savedAt)
}

export const getAsset = (id: string | null) => (id ? loaded.get(id) : undefined)

export async function storeAsset(asset: Asset): Promise<Asset> {
  loaded.set(asset.id, { asset, bitmap: await createImageBitmap(asset.blob) })
  await run('assets', 'readwrite', (store) => store.put(asset))
  return asset
}

/** Load every picture a document uses. Returns the ids that could not be found. */
export async function loadAssetsFor(doc: Doc): Promise<string[]> {
  const missing: string[] = []
  await Promise.all(assetIdsOf(doc).map(async (id) => {
    if (loaded.has(id)) return
    const asset = (await run('assets', 'readonly', (store) => store.get(id))) as Asset | undefined
    if (asset) loaded.set(id, { asset, bitmap: await createImageBitmap(asset.blob) })
    else missing.push(id)
  }))
  return missing
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number }> {
  if (file.type !== 'image/svg+xml') {
    const bitmap = await createImageBitmap(file)
    return { source: bitmap, width: bitmap.width, height: bitmap.height }
  }
  const image = new Image()
  image.src = URL.createObjectURL(file)
  try {
    await image.decode()
  } finally {
    URL.revokeObjectURL(image.src)
  }
  // Vector art has no real pixel size, so draw it large.
  const [width, height] = [image.naturalWidth || 300, image.naturalHeight || 300]
  const scale = 2000 / Math.max(width, height)
  return { source: image, width: width * scale, height: height * scale }
}

export async function importImage(file: Blob, name: string): Promise<Asset> {
  let decoded
  try {
    decoded = await decode(file)
  } catch {
    throw new Error(`"${name}" could not be opened. Use a PNG, JPG, SVG or WebP picture.`)
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(decoded.width, decoded.height))
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(decoded.width * scale)), Math.max(1, Math.round(decoded.height * scale)))
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.imageSmoothingQuality = 'high'
  context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height)
  return storeCanvas(canvas, name)
}

/** Trims empty space around the art, so size and position mean what they look like. */
export async function storeCanvas(canvas: OffscreenCanvas, name: string): Promise<Asset> {
  const { width, height } = canvas
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height)
  let [left, top, right, bottom, opaque] = [width, height, -1, -1, true]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3]
      if (alpha < 250) opaque = false
      if (alpha < 16) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  if (right < 0) throw new Error(`"${name}" is completely transparent.`)
  const trimmed = new OffscreenCanvas(right - left + 1, bottom - top + 1)
  trimmed.getContext('2d')!.drawImage(canvas, -left, -top)
  return storeAsset({
    id: crypto.randomUUID(), name, blob: await trimmed.convertToBlob({ type: 'image/png' }),
    width: trimmed.width, height: trimmed.height, opaque,
  })
}

const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** A self-contained project file with its pictures inside. */
export async function packProject(doc: Doc): Promise<Blob> {
  const assets = await Promise.all(assetIdsOf(doc).flatMap((id) => {
    const entry = loaded.get(id)
    return entry ? [toBase64(entry.asset.blob).then((data) => ({ ...entry.asset, blob: undefined, data }))] : []
  }))
  return new Blob([JSON.stringify({ app: 'sticker-studio', version: 1, doc, assets })], { type: 'application/json' })
}

export async function unpackProject(file: Blob): Promise<Doc> {
  let project
  try {
    project = JSON.parse(await file.text())
  } catch {
    throw new Error('This file is not a Puffy Prints project.')
  }
  if (project?.app !== 'sticker-studio' || project.version !== 1 || !Array.isArray(project.doc?.items)) {
    throw new Error('This file is not a Puffy Prints project.')
  }
  for (const { data, ...asset } of project.assets) {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    await storeAsset({ ...asset, blob: new Blob([bytes], { type: 'image/png' }) })
  }
  return { ...project.doc, id: crypto.randomUUID() }
}
