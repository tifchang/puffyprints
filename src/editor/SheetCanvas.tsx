import type Konva from 'konva'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text, Transformer } from 'react-konva'
import { placeBackdrop } from '../render/art'
import { makeSticker } from '../render/sticker'
import { SAFE_MARGIN_MM, type Check } from './checks'
import { SIZES, type Item } from './model'
import { addFiles, select, updateItems, useEditor } from './store'

const CUT = '#d6006f'
const INK = '#221f47'
const PADDING_PX = 36

function Sticker({ item, showCuts, flag, scale }: { item: Item; showCuts: boolean; flag?: Check['level']; scale: number }) {
  const sticker = useMemo(() => makeSticker(item), [item])
  const empty = item.type === 'image' && !item.assetId
  return (
    <Group id={`look-${item.id}`} x={item.x} y={item.y} rotation={item.rotation} listening={false}>
      {empty ? (
        <>
          <Rect x={-item.w / 2} y={-item.h / 2} width={item.w} height={item.h} cornerRadius={item.cut.shape === 'rect' ? item.cut.cornerMm : 0} fill="#e6eff3" />
          <Text text="Drop a photo" fontSize={Math.min(4, item.w / 8)} fontFamily="Gabarito Variable" fill={INK} width={item.w} x={-item.w / 2} y={-2} align="center" />
        </>
      ) : (
        <KonvaImage image={sticker.image as unknown as CanvasImageSource} x={-item.w / 2 - sticker.marginMm} y={-item.h / 2 - sticker.marginMm} width={sticker.widthMm} height={sticker.heightMm} />
      )}
      {showCuts && sticker.outlines.map((path, i) => (
        <Line key={i} points={path.flat()} closed stroke={CUT} strokeWidth={1.75} strokeScaleEnabled={false} lineJoin="round" />
      ))}
      {flag === 'stop' && (
        <Rect x={-item.w / 2} y={-item.h / 2} width={item.w} height={item.h} stroke={INK} strokeWidth={2} strokeScaleEnabled={false} dash={[3, 3]} scaleX={1} opacity={scale ? 0.7 : 0} />
      )}
    </Group>
  )
}

export function SheetCanvas({ checks }: { checks: Check[] }) {
  const { doc, selection, showCuts } = useEditor()
  const holder = useRef<HTMLElement>(null)
  const layer = useRef<Konva.Layer>(null)
  const transformer = useRef<Konva.Transformer>(null)
  const [size, setSize] = useState({ width: 800, height: 700 })
  const [dropping, setDropping] = useState(false)
  const sheet = SIZES[doc.kind]
  const corner = doc.kind === 'sticker' ? 1.5 : 0
  const backdrop = placeBackdrop(doc)

  useLayoutEffect(() => {
    const element = holder.current!
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const scale = Math.max(1, Math.min((size.width - PADDING_PX * 2) / sheet.width, (size.height - PADDING_PX * 2) / sheet.height))
  const originX = (size.width - sheet.width * scale) / 2
  const originY = (size.height - sheet.height * scale) / 2

  useEffect(() => {
    const nodes = selection.flatMap((id) => layer.current?.findOne(`#${id}`) ?? [])
    transformer.current?.nodes(nodes)
    transformer.current?.getLayer()?.batchDraw()
  }, [selection, doc])

  const flags = new Map(checks.toReversed().flatMap(({ level, itemIds }) => itemIds.map((id) => [id, level] as const)))
  const chosen = doc.items.filter(({ id }) => selection.includes(id))
  const freeShape = chosen.length === 1 && (chosen[0].type === 'shape' || (chosen[0].type === 'image' && chosen[0].cut.shape !== 'contour'))

  /** The grab handle moves; the visible sticker follows it until the change is saved. */
  const follow = (event: Konva.KonvaEventObject<Event>) => {
    const node = event.target
    const look = layer.current?.findOne(`#look-${node.id()}`)
    look?.setAttrs({ x: node.x(), y: node.y(), rotation: node.rotation(), scaleX: node.scaleX(), scaleY: node.scaleY() })
  }
  const settle = (event: Konva.KonvaEventObject<Event>) => {
    const node = event.target
    const next = { x: node.x(), y: node.y(), rotation: node.rotation() }
    const [sx, sy] = [node.scaleX(), node.scaleY()]
    node.scale({ x: 1, y: 1 })
    layer.current?.findOne(`#look-${node.id()}`)?.scale({ x: 1, y: 1 })
    // Several selected stickers settle together and count as one step.
    updateItems([node.id()], (item) => ({ ...item, ...next, w: Math.max(3, item.w * Math.abs(sx)), h: Math.max(3, item.h * Math.abs(sy)) }))
  }

  const drop = (event: DragEvent) => {
    event.preventDefault()
    setDropping(false)
    const box = holder.current!.getBoundingClientRect()
    void addFiles(event.dataTransfer.files, { x: (event.clientX - box.left - originX) / scale, y: (event.clientY - box.top - originY) / scale })
  }

  return (
    <main ref={holder} className="desk" data-dropping={dropping} onDrop={drop}
      onDragOver={(event) => { event.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)}>
      <Stage width={size.width} height={size.height} onPointerDown={(event) => {
        if (event.target === event.target.getStage() || event.target.name() === 'sheet') select([])
      }}>
        <Layer ref={layer} x={originX} y={originY} scaleX={scale} scaleY={scale}>
          <Rect name="sheet" width={sheet.width} height={sheet.height} cornerRadius={corner} fill={doc.background}
            shadowColor={INK} shadowOpacity={0.22} shadowBlur={18} shadowOffsetY={6} />
          {backdrop && (
            <Group listening={false} clipFunc={(context) => context.roundRect(0, 0, sheet.width, sheet.height, corner)}>
              <KonvaImage image={backdrop.bitmap} x={backdrop.x} y={backdrop.y} width={backdrop.w} height={backdrop.h}
                crop={{ x: backdrop.crop.sx, y: backdrop.crop.sy, width: backdrop.crop.sw, height: backdrop.crop.sh }} />
            </Group>
          )}
          <Group clipX={0} clipY={0} clipWidth={sheet.width} clipHeight={sheet.height} listening={false}>
            {doc.items.map((item) => <Sticker key={item.id} item={item} showCuts={showCuts && doc.kind === 'sticker'} flag={flags.get(item.id)} scale={scale} />)}
          </Group>
          {doc.kind === 'sticker' && (
            <Rect x={SAFE_MARGIN_MM} y={SAFE_MARGIN_MM} width={sheet.width - SAFE_MARGIN_MM * 2} height={sheet.height - SAFE_MARGIN_MM * 2}
              stroke="#8fb3c2" strokeWidth={1} strokeScaleEnabled={false} dash={[2, 5]} listening={false} />
          )}
          {doc.items.map((item) => (
            <Rect key={item.id} id={item.id} x={item.x} y={item.y} width={item.w} height={item.h} offsetX={item.w / 2} offsetY={item.h / 2}
              rotation={item.rotation} fill="transparent" draggable
              onPointerDown={(event) => {
                if (event.evt.shiftKey) select(selection.includes(item.id) ? selection.filter((id) => id !== item.id) : [...selection, item.id])
                else if (!selection.includes(item.id)) select([item.id])
              }}
              onDragMove={follow} onTransform={follow} onDragEnd={settle} onTransformEnd={settle}
              onMouseEnter={(event) => { event.target.getStage()!.container().style.cursor = 'grab' }}
              onMouseLeave={(event) => { event.target.getStage()!.container().style.cursor = '' }} />
          ))}
        </Layer>
        <Layer>
          <Transformer ref={transformer} rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]} flipEnabled={false} keepRatio
            enabledAnchors={freeShape ? undefined : ['top-left', 'top-right', 'bottom-left', 'bottom-right']}
            anchorSize={11} anchorCornerRadius={6} anchorStroke={INK} anchorFill="#ffffff" borderStroke={INK} borderStrokeWidth={1.25} rotateAnchorOffset={24}
            boundBoxFunc={(before, after) => (after.width < 3 * scale || after.height < 3 * scale ? before : after)} />
        </Layer>
      </Stage>
      {!doc.items.length && (
        <div className="empty" data-over-picture={!!backdrop} style={{ width: sheet.width * scale - 40 }}>
          <strong>{doc.kind === 'sticker' ? 'Drop or paste artwork here' : 'Drop or paste photos here'}</strong>
          <span>{doc.kind === 'sticker' ? 'See-through PNGs get a cut line that follows their shape.' : 'Or pick a photo layout on the left first.'}</span>
        </div>
      )}
    </main>
  )
}
