import { useEffect, useMemo, useState } from 'react'
import { AddPanel } from './editor/AddPanel'
import { checkDoc } from './editor/checks'
import { Inspector } from './editor/Inspector'
import { SheetCanvas } from './editor/SheetCanvas'
import { SheetsDialog } from './editor/SheetsDialog'
import { change, duplicateSelected, nudge, pastePictures, redo, removeSelected, say, select, toggleCuts, undo, useEditor } from './editor/store'
import { MachineDialog } from './printer/MachineDialog'
import { PrintDialog, type PrintSource } from './printer/PrintDialog'
import { useMachine } from './printer/machine'
import { buildPrintFiles, exportForDesignSpace, exportPage } from './render/sheet'
import { download } from './ui'

const typing = (target: EventTarget | null) => target instanceof HTMLElement && target.matches('input:not([type=range]):not([type=checkbox]), textarea, select')

const Arrow = ({ flip = false }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden
    transform={flip ? 'scale(-1 1)' : undefined}>
    <path d="M9 5 4 10l5 5M4 10h10a5.5 5.5 0 0 1 0 11h-3" />
  </svg>
)

const Printer = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M7 8V3h10v5M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M7 14h10v7H7z" />
  </svg>
)

export function App() {
  const { doc, notice, busy, showCuts, past, future } = useEditor()
  const { link, simulated, settings, job } = useMachine()
  const [dialog, setDialog] = useState<'sheets' | 'machine' | null>(null)
  const [printing, setPrinting] = useState<PrintSource | null>(null)
  const checks = useMemo(() => checkDoc(doc), [doc])
  const modal = dialog !== null || printing !== null

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (modal || typing(event.target)) return
      const command = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      const step = event.shiftKey ? 5 : 0.5
      if (command && key === 'z') event.shiftKey ? redo() : undo()
      else if (command && key === 'd') duplicateSelected()
      else if (command && key === 'a') select(useEditor.getState().doc.items.map(({ id }) => id))
      else if (command) return
      else if (key === 'backspace' || key === 'delete') removeSelected()
      else if (key === 'escape') select([])
      else if (key === 'arrowleft') nudge(-step, 0)
      else if (key === 'arrowright') nudge(step, 0)
      else if (key === 'arrowup') nudge(0, -step)
      else if (key === 'arrowdown') nudge(0, step)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (!modal && pastePictures(event.clipboardData, typing(event.target))) event.preventDefault()
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [modal])

  const running = job !== null && job.result === null
  useEffect(() => {
    if (!running) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [running])

  const save = async (make: Promise<Blob>, name: string) => {
    try {
      download(await make, name)
    } catch (error) {
      say(`Could not export: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const printSheet = () => setPrinting({ title: doc.name, checks, build: () => buildPrintFiles(doc, settings.offset, settings.cut) })
  const machineLabel = link === 'on' ? (simulated ? 'Machine: practice printer' : 'Machine: StickerPix connected') : link === 'connecting' ? 'Machine: connecting' : 'Machine: not connected'

  return (
    <div className="app">
      <header className="topbar">
        <div className="group">
          <h1 className="brand"><img src="/logo.png" alt="" />Puffy Prints</h1>
          <button className="quiet" onClick={() => setDialog('sheets')}>My sheets</button>
          <button className="quiet icon" aria-label="Undo" title="Undo" onClick={undo} disabled={!past.length}><Arrow /></button>
          <button className="quiet icon" aria-label="Redo" title="Redo" onClick={redo} disabled={!future.length}><Arrow flip /></button>
        </div>
        <input className="doc-name" aria-label="Sheet name" title="Rename this sheet" value={doc.name}
          onChange={(event) => { const name = event.target.value; change((current) => ({ ...current, name }), 'name') }} />
        <div className="group end">
          {doc.kind === 'sticker' && (
            <label className="switch"><input type="checkbox" checked={showCuts} onChange={toggleCuts} />Cut lines</label>
          )}
          <button className="quiet icon machine" data-link={link === 'on' && simulated ? 'practice' : link} aria-label={machineLabel} title={machineLabel} onClick={() => setDialog('machine')}><Printer /></button>
          {doc.kind === 'sticker' ? (
            <>
              <button className="quiet" disabled={!doc.items.length} onClick={() => save(exportForDesignSpace(doc), `${doc.name}.zip`)}>Export for Design Space</button>
              <button className="print" disabled={!doc.items.length} onClick={printSheet}>Print and cut</button>
            </>
          ) : (
            <button className="print" disabled={!doc.items.length && !doc.backdrop} onClick={() => save(exportPage(doc), `${doc.name}.png`)}>Export photo page</button>
          )}
        </div>
      </header>
      <AddPanel />
      <SheetCanvas checks={checks} />
      <Inspector checks={checks} />
      {(notice || busy) && (
        <div className="toast" role="status">
          <span>{busy ?? notice}</span>
          {!busy && <button onClick={() => say(null)}>Dismiss</button>}
        </div>
      )}
      {dialog === 'sheets' && <SheetsDialog onClose={() => setDialog(null)} />}
      {dialog === 'machine' && <MachineDialog onClose={() => setDialog(null)} onPrint={(source) => { setDialog(null); setPrinting(source) }} />}
      {printing && <PrintDialog source={printing} onClose={() => setPrinting(null)} />}
    </div>
  )
}
