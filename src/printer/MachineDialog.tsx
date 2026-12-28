import { useState } from 'react'
import { alignmentSheet } from '../render/testSheets'
import { Dialog, Slider } from '../ui'
import type { PrintSource } from './PrintDialog'
import { connect, disconnect, refreshStatus, updateSettings, useMachine } from './machine'
import { DEFAULT_CUT_SETTINGS, PRESSURE_LIMITS } from './plt'

const MAX_OFFSET_MM = 3
const limit = (value: number) => Math.min(MAX_OFFSET_MM, Math.max(-MAX_OFFSET_MM, Math.round(value * 100) / 100))

export function MachineDialog({ onClose, onPrint }: { onClose: () => void; onPrint: (source: PrintSource) => void }) {
  const { link, reachable, simulated, status, error, settings } = useMachine()
  const { offset, cut } = settings
  const [reading, setReading] = useState({ x: '0', y: '0' })
  const [dx, dy] = [Number(reading.x), Number(reading.y)]
  const valid = Number.isFinite(dx) && Number.isFinite(dy)
  return (
    <Dialog title="Machine" onClose={onClose}>
      <section>
        {link === 'on' && status ? (
          <>
            <dl>
              <dt>Machine</dt><dd>{status.model}</dd>
              <dt>State</dt><dd>{status.stateLabel}</dd>
              <dt>Prints left</dt><dd>{status.printsLeft ?? 'Not reported'}</dd>
              <dt>Firmware</dt><dd>{status.firmware}</dd>
            </dl>
            {status.alerts.map((alert) => <p key={alert} className="note stop">{alert}</p>)}
            <div className="row"><button onClick={() => void refreshStatus()}>Refresh</button><button onClick={() => void disconnect()}>Disconnect</button></div>
          </>
        ) : (
          <>
            <p>Turn the StickerPix on, quit Design Space on every device, and pair the machine in System Settings under Bluetooth. It will still say "Not Connected" there, which is normal. Connecting only reads its status.</p>
            {!reachable && <p className="note stop">This browser cannot reach the machine. Open Puffy Prints in Chrome or Edge.</p>}
            <div className="row">
              <button className="primary" disabled={link === 'connecting' || !reachable} onClick={() => void connect('machine')}>{link === 'connecting' ? 'Connecting' : 'Connect StickerPix'}</button>
              <button disabled={link === 'connecting'} onClick={() => void connect('practice')}>Use a practice printer</button>
            </div>
          </>
        )}
        {error && <p className="note stop">{error}</p>}
      </section>
      <section>
        <h3>Line up cuts with the print</h3>
        <p>Print the alignment sheet, read where the cuts cross the scales, and enter the numbers. Uses one sticker sheet.</p>
        <button onClick={() => onPrint({ title: 'Alignment sheet', checks: [], build: () => alignmentSheet(offset, cut) })}>Print alignment sheet</button>
        <div className="row">
          <label className="field"><span>Right edge scale, mm</span><input inputMode="decimal" value={reading.x} onChange={(event) => setReading({ ...reading, x: event.target.value })} /></label>
          <label className="field"><span>Bottom edge scale, mm</span><input inputMode="decimal" value={reading.y} onChange={(event) => setReading({ ...reading, y: event.target.value })} /></label>
        </div>
        <div className="row">
          <button disabled={!valid || (!dx && !dy)} onClick={() => { updateSettings({ offset: { x: limit(offset.x + dx), y: limit(offset.y + dy) } }); setReading({ x: '0', y: '0' }) }}>Apply correction</button>
          {(offset.x !== 0 || offset.y !== 0) && <button onClick={() => updateSettings({ offset: { x: 0, y: 0 } })}>Reset</button>}
        </div>
        <p className="hint">Current correction: {offset.x} mm across, {offset.y} mm down.</p>
      </section>
      <section>
        <h3>Blade pressure</h3>
        <Slider label="Pressure" value={cut.pressure} min={PRESSURE_LIMITS[0]} max={PRESSURE_LIMITS[1]} step={1} onChange={(pressure) => updateSettings({ cut: { pressure } })} />
        <p className="hint">{DEFAULT_CUT_SETTINGS.pressure} is the normal setting. Raise it by 1 or 2 if stickers do not separate cleanly.</p>
      </section>
      {link === 'on' && simulated && <p className="note">You are using the practice printer.</p>}
    </Dialog>
  )
}
