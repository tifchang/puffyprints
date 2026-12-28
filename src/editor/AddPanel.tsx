import { useRef } from 'react'
import { shapePath } from '../render/art'
import { PHOTO_LAYOUTS, SHAPES, type ShapeName } from './model'
import { addFiles, addShape, addText, arrangeAll, change, fillSheet, select, setBackdrop, useEditor } from './store'

const SHAPE_LABELS: Record<ShapeName, string> = {
  circle: 'Circle', rounded: 'Rectangle', heart: 'Heart', star: 'Star', burst: 'Burst', speech: 'Speech bubble',
}

/** Path2D cannot be put in SVG, so shapes draw themselves on a small canvas. */
function ShapeIcon({ shape }: { shape: ShapeName }) {
  return (
    <canvas width={56} height={56} aria-hidden ref={(canvas) => {
      const context = canvas?.getContext('2d')
      if (!context) return
      const wide = shape === 'rounded' || shape === 'speech'
      context.clearRect(0, 0, 56, 56)
      context.fillStyle = '#221f47'
      context.setTransform(1, 0, 0, 1, 6, wide ? 11 : 6)
      context.fill(shapePath(shape, 44, wide ? 34 : 44))
      context.setTransform(1, 0, 0, 1, 0, 0)
    }} />
  )
}

const LAYOUT_ICONS: Record<string, [number, number]> = { full: [1, 1], two: [1, 2], four: [2, 2], eight: [2, 4], strips: [2, 1] }

export function AddPanel() {
  const picker = useRef<HTMLInputElement>(null)
  const backdropPicker = useRef<HTMLInputElement>(null)
  const { doc } = useEditor()
  const cuttable = doc.items.some((item) => item.cut.shape !== 'none')
  const applyLayout = (id: string) => {
    const items = PHOTO_LAYOUTS.find((layout) => layout.id === id)!.build(doc.kind)
    // Pictures already on the sheet move into the new frames.
    const pictures = doc.items.flatMap((item) => (item.type === 'image' && item.assetId ? [item.assetId] : []))
    let next = 0
    change((current) => ({ ...current, items: items.map((item) => (item.type === 'image' ? { ...item, assetId: pictures[next++] ?? null } : item)) }))
    select([])
  }
  return (
    <aside className="panel add" aria-label="Add to sheet">
      <button className="primary" onClick={() => picker.current?.click()}>Add pictures</button>
      <input ref={picker} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
        onChange={(event) => { void addFiles([...(event.target.files ?? [])]); event.target.value = '' }} />
      <button onClick={addText}>Add text</button>
      <button onClick={() => backdropPicker.current?.click()}>{doc.backdrop ? 'Change background' : 'Add background'}</button>
      <input ref={backdropPicker} type="file" hidden accept="image/*" data-use="background"
        onChange={(event) => { const [file] = event.target.files ?? []; if (file) void setBackdrop(file); event.target.value = '' }} />
      <section>
        <h2>Shapes</h2>
        <div className="shapes">
          {SHAPES.map((shape) => (
            <button key={shape} title={SHAPE_LABELS[shape]} aria-label={`Add ${SHAPE_LABELS[shape].toLowerCase()}`} onClick={() => addShape(shape)}><ShapeIcon shape={shape} /></button>
          ))}
        </div>
      </section>
      <section>
        <h2>Photo layouts</h2>
        <div className="layouts">
          {PHOTO_LAYOUTS.map(({ id, label }) => (
            <button key={id} onClick={() => applyLayout(id)}>
              <span className="layout-icon" data-strips={id === 'strips'} style={{ gridTemplateColumns: `repeat(${LAYOUT_ICONS[id][0]}, 1fr)` }}>
                {Array.from({ length: LAYOUT_ICONS[id][0] * LAYOUT_ICONS[id][1] }, (_, i) => <i key={i} />)}
              </span>
              {label}
            </button>
          ))}
        </div>
      </section>
      {doc.kind === 'sticker' && (
        <section>
          <h2>Arrange</h2>
          <button disabled={!cuttable} onClick={arrangeAll}>Tidy up</button>
          <button disabled={!cuttable} onClick={fillSheet}>Fill the sheet with copies</button>
        </section>
      )}
    </aside>
  )
}
