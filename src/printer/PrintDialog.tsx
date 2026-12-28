import { useEffect, useMemo, useState } from 'react'
import type { Check } from '../editor/checks'
import { onPaper, type PrintFiles } from '../render/sheet'
import { Dialog, Picture } from '../ui'
import { MAX_COPIES } from './job'
import { clearJob, connect, printFiles, refreshStatus, useMachine } from './machine'
import { estimateSeconds, parsePlt } from './plt'
import { fromCutter, RASTER, toPixel } from './profile'

export interface PrintSource {
  title: string
  checks: Check[]
  build: () => Promise<PrintFiles>
}

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`

export function PrintDialog({ source, onClose }: { source: PrintSource; onClose: () => void }) {
  const { link, reachable, simulated, status, error, job, settings } = useMachine()
  const [files, setFiles] = useState<PrintFiles | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [copies, setCopies] = useState(1)
  const [view, setView] = useState<'cuts' | 'print'>('cuts')
  const paper = useMemo(() => files && onPaper(view === 'cuts' ? files.preview : files.image), [files, view])
  const running = job !== null && job.result === null
  const stops = source.checks.filter(({ level }) => level === 'stop')

  useEffect(() => {
    if (stops.length) return
    source.build().then(setFiles, (reason) => setProblem(reason instanceof Error ? reason.message : String(reason)))
    void refreshStatus()
  }, [source])

  const close = () => {
    clearJob()
    onClose()
  }

  if (job && files) return <Progress title={source.title} files={files} offset={settings.offset} onClose={close} onAgain={clearJob} running={running} />

  const estimate = files ? estimateSeconds(files.plt).total * copies : 0
  const outOfInk = status?.printsLeft != null && status.printsLeft < copies
  const ready = link === 'on' && status?.state === 20 && !status.alerts.length
  return (
    <Dialog title={`Print ${source.title}`} onClose={close} wide>
      <div className="print-layout">
        <div className="preview">
          {paper ? <Picture canvas={paper} label="Preview of the printed sheet" /> : <p>{stops.length ? 'Fix the problems listed to see the final sheet.' : (problem ?? 'Preparing the sheet')}</p>}
        </div>
        <div className="print-steps">
          {stops.map(({ message }) => <p key={message} className="note stop">{message}</p>)}
          {problem && <p className="note stop">{problem}</p>}
          {files && (
            <>
              <label className="switch"><input type="checkbox" checked={view === 'cuts'} onChange={(event) => setView(event.target.checked ? 'cuts' : 'print')} />Show cut lines</label>
              <p className="hint">This is read back from the exact files the machine will get. Cut lines are not printed. The white ends are paper the machine cannot print on.</p>
            </>
          )}
          {link !== 'on' ? (
            <section>
              <h3>Connect the machine</h3>
              <ol className="steps">
                <li>Turn the StickerPix on and quit Design Space on every device.</li>
                <li>Pair it once in System Settings, under Bluetooth. It will still say "Not Connected" there, which is normal.</li>
                <li>Connect here. This can take a few seconds.</li>
              </ol>
              {!reachable && <p className="note stop">This browser cannot reach the machine. Open Puffy Prints in Chrome or Edge.</p>}
              <button className="primary" disabled={link === 'connecting' || !reachable} onClick={() => void connect('machine')}>{link === 'connecting' ? 'Connecting' : 'Connect StickerPix'}</button>
              <button className="quiet" disabled={link === 'connecting'} onClick={() => void connect('practice')}>Try it with a practice printer</button>
            </section>
          ) : (
            <section>
              <h3>{simulated ? 'Practice printer' : status?.model}</h3>
              <p>{status?.stateLabel}{status?.printsLeft != null && `, ${status.printsLeft} prints left in the cartridge`}</p>
              {status?.alerts.map((alert) => <p key={alert} className="note stop">{alert}</p>)}
              {simulated && <p className="note">Nothing will really print. The practice run plays at four times normal speed.</p>}
              <label className="field"><span>Copies</span>
                <input type="number" min={1} max={MAX_COPIES} value={copies} onChange={(event) => setCopies(Math.min(MAX_COPIES, Math.max(1, Math.round(Number(event.target.value)) || 1)))} />
              </label>
              {outOfInk && <p className="note">The cartridge may run out before this finishes.</p>}
              <p className="hint">Load 4 x 7 sticker sheets, printing side up. Takes about {minutes(estimate)}.</p>
              <button className="print" disabled={!files || !ready || stops.length > 0} onClick={() => files && void printFiles(files, copies)}>
                Print {copies} {copies === 1 ? 'sheet' : 'sheets'}
              </button>
              {!ready && <button className="quiet" onClick={() => void refreshStatus()}>Check the machine again</button>}
            </section>
          )}
          {error && <p className="note stop">{error}</p>}
        </div>
      </div>
    </Dialog>
  )
}

/** How far each stage has taken the sheet: yellow, magenta, cyan, protective layer, then cutting. */
const REACHED: Record<number, number> = { 3018: 1, 3019: 2, 3020: 3, 3021: 4, 3028: 5, 3029: 5, 3030: 6, 3031: 6 }
const PASSES = ['Yellow', 'Magenta', 'Cyan', 'Protective layer', 'Cut'] as const

function Progress({ title, files, offset, running, onClose, onAgain }: {
  title: string; files: PrintFiles; offset: { x: number; y: number }; running: boolean; onClose: () => void; onAgain: () => void
}) {
  const { job, simulated } = useMachine()
  const event = job?.event ?? null
  const stage = event?.type === 'stage' ? event : null
  const [reached, setReached] = useState(0)
  const [copy, setCopy] = useState(1)
  useEffect(() => {
    if (!stage) return
    if (stage.copy > copy) {
      setCopy(stage.copy)
      setReached(REACHED[stage.code] ?? 0)
    } else setReached((now) => Math.max(now, REACHED[stage.code] ?? 0))
  }, [stage, copy])

  /** The real artwork split into the machine's ribbon colors, each laid over the last. */
  const layers = useMemo(() => {
    const [width, height] = [RASTER.width / 3, RASTER.height / 3]
    const small = new OffscreenCanvas(width, height)
    const context = small.getContext('2d', { willReadFrequently: true })!
    context.drawImage(files.image, 0, 0, width, height)
    return [1, 2, 3].map((inks) => {
      const canvas = new OffscreenCanvas(width, height)
      const pixels = context.getImageData(0, 0, width, height)
      for (let i = 0; i < pixels.data.length; i += 4) {
        if (inks < 3) pixels.data[i] = 255
        if (inks < 2) pixels.data[i + 1] = 255
      }
      canvas.getContext('2d')!.putImageData(pixels, 0, 0)
      return canvas
    })
  }, [files])
  const strokes = useMemo(() => parsePlt(files.plt).map(({ points }) =>
    points.map((point) => { const [x, y] = fromCutter(point); return toPixel([x + offset.x, y + offset.y]).map(Math.round).join(',') }).join(' ')), [files, offset])

  const result = job?.result
  const done = result?.kind === 'done'
  const level = done ? 6 : reached
  const cutsDone = done ? strokes.length : reached >= 6 ? Math.max(stage?.cutsDone ?? 0, 0) : 0
  const heading = done ? (simulated ? 'Practice run finished' : 'Your sheet is ready') : result ? (result.kind === 'unknown' ? 'Check the machine' : 'The sheet did not finish')
    : event?.type === 'sending' ? 'Sending to the machine' : (stage?.label ?? 'Getting ready')
  return (
    <Dialog title={title} onClose={onClose} wide>
      <div className="print-layout">
        <div className="preview passes">
          {layers.map((canvas, i) => <div key={i} className="pass" data-on={level > i}><Picture canvas={canvas} label="" /></div>)}
          <div className="gloss" data-on={level === 4} />
          <svg viewBox={`0 0 ${RASTER.width} ${RASTER.height}`} aria-hidden>
            {strokes.slice(0, cutsDone).map((points, i) => <polyline key={i} points={points} />)}
          </svg>
        </div>
        <div className="print-steps" aria-live="polite">
          <h3 className="stage">{heading}</h3>
          {event?.type === 'sending' && running && <progress max={event.total} value={event.sent} aria-label="Sending" />}
          {running && (
            <ol className="pass-list">
              {PASSES.map((name, i) => <li key={name} data-pass={name.split(' ')[0].toLowerCase()} data-state={level > i + (i === 4 ? 1 : 0) ? 'on' : 'waiting'}>{name}</li>)}
            </ol>
          )}
          {running && stage && stage.copies > 1 && <p>Sheet {Math.max(1, stage.copy)} of {stage.copies}</p>}
          {running && stage?.secondsLeft != null && <p>About {stage.secondsLeft > 75 ? minutes(stage.secondsLeft) : `${stage.secondsLeft} seconds`} left{stage.copies > 1 ? ' on this sheet' : ''}</p>}
          {running && stage?.alerts.map((alert) => <p key={alert} className="note stop">{alert}</p>)}
          {running && <p className="hint">Keep this tab open to follow along. Closing it does not stop the machine.</p>}
          {done && <p>{simulated ? 'Connect the StickerPix to print this for real.' : 'Lift the sheet out once the machine has stopped moving.'}</p>}
          {result && result.kind !== 'done' && <p className="note stop">{result.message}</p>}
          {result && <div className="row"><button className="primary" onClick={onClose}>Done</button><button onClick={onAgain}>Back to print options</button></div>}
        </div>
      </div>
    </Dialog>
  )
}
