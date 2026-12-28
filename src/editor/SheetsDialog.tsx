import { useEffect, useRef, useState } from 'react'
import { Dialog, download } from '../ui'
import { deleteDoc, listDocs, packProject, saveDoc, unpackProject } from './assets'
import { newDoc, SIZES, type Doc, type DocKind } from './model'
import { openDoc, say, useEditor } from './store'

export function SheetsDialog({ onClose }: { onClose: () => void }) {
  const { doc } = useEditor()
  const [docs, setDocs] = useState<(Doc & { savedAt: number })[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const refresh = () => listDocs().then(setDocs, () => say('Saved sheets could not be read.'))
  useEffect(() => { void refresh() }, [])

  const open = async (next: Doc) => {
    // Autosave waits a moment, so store the current sheet before leaving it.
    if (doc.items.length || doc.backdrop) await saveDoc(doc)
    await openDoc(next)
    onClose()
  }
  const create = (kind: DocKind) => void open(newDoc(kind))
  const openFile = async (file: File) => {
    try {
      const next = await unpackProject(file)
      await saveDoc(next)
      await open(next)
    } catch (error) {
      say(error instanceof Error ? error.message : String(error))
      onClose()
    }
  }
  return (
    <Dialog title="My sheets" onClose={onClose}>
      <div className="row">
        <button className="primary" onClick={() => create('sticker')}>New sticker sheet</button>
        <button onClick={() => create('photo')}>New 4 x 6 photo page</button>
      </div>
      <ul className="docs">
        {docs.map((saved) => (
          <li key={saved.id}>
            <button className="quiet" onClick={() => void open(saved)} disabled={saved.id === doc.id}>
              <strong>{saved.name || 'Untitled'}</strong>
              <span>{saved.id === doc.id ? 'Open now' : `${SIZES[saved.kind].label}, ${new Date(saved.savedAt).toLocaleDateString()}`}</span>
            </button>
            {saved.id !== doc.id && <DeleteButton name={saved.name} onDelete={() => void deleteDoc(saved.id).then(refresh)} />}
          </li>
        ))}
      </ul>
      <p className="hint">Sheets are saved in this browser as you work. Save a copy to keep one safe or move it to another computer.</p>
      <div className="row">
        <button onClick={() => void packProject(doc).then((blob) => download(blob, `${doc.name}.stickers.json`))}>Save a copy</button>
        <button onClick={() => picker.current?.click()}>Open a copy</button>
        <input ref={picker} type="file" hidden accept=".json,application/json" onChange={(event) => { const [file] = event.target.files ?? []; if (file) void openFile(file) }} />
      </div>
    </Dialog>
  )
}

function DeleteButton({ name, onDelete }: { name: string; onDelete: () => void }) {
  const [sure, setSure] = useState(false)
  return sure
    ? <button className="danger" onClick={onDelete} onBlur={() => setSure(false)}>Delete for good</button>
    : <button className="quiet" aria-label={`Delete ${name}`} onClick={() => setSure(true)}>Delete</button>
}
