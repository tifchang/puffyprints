import { useEffect, useRef, useState } from 'react'
import { Choice, Colour, Slider } from '../ui'
import type { Check } from './checks'
import { FONTS, SIZES, type Backdrop, type CutShape, type ImageItem, type Item } from './model'
import {
  change, cutOutBackground, duplicateSelected, makeBackdrop, removeSelected, reorder, replacePicture, restoreBackground, select, updateCut, updateItems, updateText, useEditor,
} from './store'

const CUT_SHAPES: { value: CutShape; label: string }[] = [
  { value: 'contour', label: 'Follow artwork' }, { value: 'rect', label: 'Rectangle' }, { value: 'ellipse', label: 'Oval' }, { value: 'none', label: 'Print only' },
]

function CutSection({ items }: { items: Item[] }) {
  const ids = items.map(({ id }) => id)
  const { cut } = items[0]
  const same = <T,>(read: (item: Item) => T) => (items.every((item) => read(item) === read(items[0])) ? read(items[0]) : null)
  const cutting = items.some((item) => item.cut.shape !== 'none')
  return (
    <section>
      <h2>Cut line</h2>
      <Choice label="Cut shape" value={same((item) => item.cut.shape)} options={CUT_SHAPES} onChange={(shape) => updateCut(ids, { shape })} />
      {cutting && (
        <>
          <Slider label="Border" value={cut.borderMm} min={0} max={6} step={0.25} unit=" mm" onChange={(borderMm) => updateCut(ids, { borderMm })} />
          <Colour label={cut.borderMm > 0 ? 'Border color' : 'Color behind gaps'} value={cut.borderColor} onChange={(borderColor) => updateCut(ids, { borderColor })} />
          {cut.borderMm === 0 && <p className="hint">With no border, edge colors are stretched slightly past the cut so no paper shows.</p>}
          {cut.shape === 'rect' && <Slider label="Rounded corners" value={cut.cornerMm} min={0} max={15} step={0.5} unit=" mm" onChange={(cornerMm) => updateCut(ids, { cornerMm })} />}
          {cut.shape === 'contour' && (
            <>
              <Slider label="Smoothness" value={cut.smoothMm} min={0} max={4} step={0.2} onChange={(smoothMm) => updateCut(ids, { smoothMm })} />
              <label className="switch"><input type="checkbox" checked={cut.onePiece} onChange={(event) => updateCut(ids, { onePiece: event.target.checked })} />Keep as one sticker</label>
            </>
          )}
        </>
      )}
    </section>
  )
}

function PictureSection({ item }: { item: ImageItem }) {
  const picker = useRef<HTMLInputElement>(null)
  const [strength, setStrength] = useState(40)
  const patch = (values: Partial<ImageItem>) => updateItems([item.id], (now) => ({ ...now, ...values }) as ImageItem, 'crop')
  return (
    <section>
      <h2>Picture</h2>
      {item.assetId && (
        <>
          <div className="row">
            <button className="primary" onClick={() => void cutOutBackground(item.id, strength)}>{item.originalId ? 'Remove again' : 'Remove background'}</button>
            {item.originalId && <button onClick={() => restoreBackground(item.id)}>Restore</button>}
          </div>
          <Slider label="Removal strength" value={strength} min={5} max={150} step={5} onChange={setStrength} />
          <p className="hint">{item.originalId ? 'Raise the strength if some background is left. Lower it if part of the picture is missing.' : 'Works best on plain backgrounds.'}</p>
        </>
      )}
      <button onClick={() => picker.current?.click()}>{item.assetId ? 'Replace picture' : 'Choose picture'}</button>
      {item.assetId && <button onClick={() => makeBackdrop(item)}>Use as background</button>}
      <input ref={picker} type="file" hidden accept="image/*" onChange={(event) => { const [file] = event.target.files ?? []; if (file) void replacePicture(item.id, file); event.target.value = '' }} />
      {item.assetId && item.cut.shape !== 'contour' && (
        <>
          <Slider label="Zoom" value={item.zoom} min={1} max={4} step={0.05} format={(zoom) => `${Math.round(zoom * 100)}%`} onChange={(zoom) => patch({ zoom })} />
          <Slider label="Left to right" value={item.panX} min={-1} max={1} step={0.05} format={() => ''} onChange={(panX) => patch({ panX })} />
          <Slider label="Top to bottom" value={item.panY} min={-1} max={1} step={0.05} format={() => ''} onChange={(panY) => patch({ panY })} />
        </>
      )}
    </section>
  )
}

function BackdropSection({ backdrop }: { backdrop: Backdrop }) {
  const patch = (values: Partial<Backdrop>) => change((doc) => (doc.backdrop ? { ...doc, backdrop: { ...doc.backdrop, ...values } } : doc), 'backdrop')
  return (
    <section>
      <h2>Background picture</h2>
      <Slider label="Zoom" value={backdrop.zoom} min={1} max={4} step={0.05} format={(zoom) => `${Math.round(zoom * 100)}%`} onChange={(zoom) => patch({ zoom })} />
      <Slider label="Left to right" value={backdrop.panX} min={-1} max={1} step={0.05} format={() => ''} onChange={(panX) => patch({ panX })} />
      <Slider label="Top to bottom" value={backdrop.panY} min={-1} max={1} step={0.05} format={() => ''} onChange={(panY) => patch({ panY })} />
      <button onClick={() => change((doc) => ({ ...doc, backdrop: undefined }))}>Remove background picture</button>
      <p className="hint">Prints behind your stickers and is never cut.</p>
    </section>
  )
}

function SizeSection({ item }: { item: Item }) {
  const resize = (width: number) => {
    if (!(width >= 3 && width <= 200)) return
    updateItems([item.id], (now) => ({ ...now, w: width, h: (now.h * width) / now.w }), 'size')
  }
  // Typing is only applied when finished, so half-typed numbers do not resize the sticker.
  const [draft, setDraft] = useState(item.w.toFixed(1))
  useEffect(() => setDraft(item.w.toFixed(1)), [item.w])
  return (
    <section>
      <h2>Size</h2>
      <label className="field"><span>Width in mm</span>
        <input inputMode="decimal" value={draft} onChange={(event) => setDraft(event.target.value)}
          onBlur={() => { resize(Number(draft)); setDraft(item.w.toFixed(1)) }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      </label>
      <Slider label="Turn" value={Math.round(((item.rotation % 360) + 540) % 360 - 180)} min={-180} max={180} step={1} unit="°"
        onChange={(rotation) => updateItems([item.id], (now) => ({ ...now, rotation }), 'turn')} />
    </section>
  )
}

export function Inspector({ checks }: { checks: Check[] }) {
  const { doc, selection } = useEditor()
  const items = doc.items.filter(({ id }) => selection.includes(id))
  const [item] = items
  const single = items.length === 1 ? item : null
  return (
    <aside className="panel inspect" aria-label="Settings">
      {checks.length > 0 && (
        <section className="checks" aria-label="Checks">
          <h2>{checks.some(({ level }) => level === 'stop') ? 'Fix before printing' : 'Worth a look'}</h2>
          {checks.map((check) => (
            <button key={check.message} data-level={check.level} onClick={() => select(check.itemIds)} disabled={!check.itemIds.length}>
              {check.message}{check.itemIds.length > 1 ? ` (${check.itemIds.length} items)` : ''}
            </button>
          ))}
        </section>
      )}
      {!item && (
        <section>
          <h2>Sheet</h2>
          <p>{SIZES[doc.kind].label}</p>
          <Colour label="Sheet color" value={doc.background} onChange={(background) => change((now) => ({ ...now, background }), 'background')} />
          {doc.kind === 'photo'
            ? <p className="hint">Photo paper prints through Design Space for now. Export the page, then upload it there.</p>
            : <p className="hint">Select a sticker to change its cut line.</p>}
        </section>
      )}
      {!item && doc.backdrop && <BackdropSection backdrop={doc.backdrop} />}
      {single?.type === 'text' && (
        <section>
          <h2>Text</h2>
          <textarea aria-label="Text" rows={2} value={single.text} onChange={(event) => updateText(single.id, { text: event.target.value })} />
          <label className="field"><span>Font</span>
            <select value={single.font} onChange={(event) => updateText(single.id, { font: event.target.value })}>
              {FONTS.map(({ name, label }) => <option key={name} value={name}>{label}</option>)}
            </select>
          </label>
          <label className="switch"><input type="checkbox" checked={single.bold} onChange={(event) => updateText(single.id, { bold: event.target.checked })} />Bold</label>
          <Colour label="Text color" value={single.color} onChange={(color) => updateText(single.id, { color })} />
        </section>
      )}
      {single?.type === 'shape' && (
        <section>
          <h2>Shape</h2>
          <Colour label="Fill color" value={single.color} onChange={(color) => updateItems([single.id], (now) => ({ ...now, color }) as Item, 'color')} />
        </section>
      )}
      {single?.type === 'image' && <PictureSection key={single.id} item={single} />}
      {items.length > 0 && doc.kind === 'sticker' && <CutSection items={items} />}
      {single && <SizeSection item={single} />}
      {items.length > 0 && (
        <section>
          <h2>{items.length > 1 ? `${items.length} items` : 'Item'}</h2>
          <div className="row"><button onClick={duplicateSelected}>Duplicate</button><button onClick={removeSelected}>Delete</button></div>
          <div className="row"><button onClick={() => reorder('front')}>Bring to front</button><button onClick={() => reorder('back')}>Send to back</button></div>
        </section>
      )}
    </aside>
  )
}
