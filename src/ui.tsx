import { useEffect, useRef, type ReactNode } from 'react'

export function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name.replace(/[/\\:]/g, '-')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog ref={ref} className={wide ? 'wide' : undefined} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose() }}>
      <div className="dialog-head">
        <h2>{title}</h2>
        <button className="quiet" onClick={onClose}>Close</button>
      </div>
      {children}
    </dialog>
  )
}

export function Slider({ label, value, min, max, step, unit = '', onChange, format }: {
  label: string; value: number; min: number; max: number; step: number; unit?: string
  onChange: (value: number) => void; format?: (value: number) => string
}) {
  return (
    <label className="slider">
      <span>{label}</span>
      <output>{format ? format(value) : `${Number(value.toFixed(2))}${unit}`}</output>
      <input type="range" aria-label={label} {...{ min, max, step, value }} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  )
}

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T | null; options: { value: T; label: string }[]; onChange: (value: T) => void
}) {
  return (
    <div className="choice" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  )
}

export function Colour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="colour"><span>{label}</span><input type="color" value={value} onChange={(event) => onChange(event.target.value)} /></label>
  )
}

/** Shows an offscreen canvas, scaled to its box by CSS. */
export function Picture({ canvas, label }: { canvas: OffscreenCanvas; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = ref.current!
    target.width = canvas.width
    target.height = canvas.height
    target.getContext('2d')!.drawImage(canvas, 0, 0)
  }, [canvas])
  return <canvas ref={ref} role="img" aria-label={label} />
}
