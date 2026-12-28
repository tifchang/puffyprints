/** The app's one printer connection, plus settings that belong to the machine. */
import { create } from 'zustand'
import type { Offset, PrintFiles } from '../render/sheet'
import { runJob, JobUnknown, type JobEvent } from './job'
import { MacLinkError, macLinkSupported, MacLinkTransport } from './macLink'
import { DEFAULT_CUT_SETTINGS, type CutSettings } from './plt'
import { PrinterSession, PrinterTimeout } from './session'
import { SimulatedPrinter } from './simulator'
import type { PrinterStatus } from './status'
import { webSerialSupported, WebSerialTransport } from './webSerial'

export interface MachineSettings {
  offset: Offset
  cut: CutSettings
}

const DEFAULTS: MachineSettings = { offset: { x: 0, y: 0 }, cut: DEFAULT_CUT_SETTINGS }
const KEY = 'sticker-studio-machine'

function loadSettings(): MachineSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { cut: { pressure: saved.cut?.pressure ?? DEFAULTS.cut.pressure }, offset: { ...DEFAULTS.offset, ...saved.offset } }
  } catch {
    return DEFAULTS
  }
}

export type JobResult = { kind: 'done' } | { kind: 'failed' | 'unknown'; message: string }

interface MachineState {
  link: 'off' | 'connecting' | 'on'
  /** False when this browser has no way to reach a real printer. */
  reachable: boolean
  simulated: boolean
  status: PrinterStatus | null
  error: string | null
  job: { event: JobEvent | null; result: JobResult | null; copies: number } | null
  settings: MachineSettings
}

export const useMachine = create<MachineState>(() => ({
  link: 'off', reachable: true, simulated: false, status: null, error: null, job: null, settings: loadSettings(),
}))
const { getState: get, setState: set } = useMachine
let session: PrinterSession | null = null

export function updateSettings(patch: Partial<MachineSettings>) {
  const settings = { ...get().settings, ...patch }
  localStorage.setItem(KEY, JSON.stringify(settings))
  set({ settings })
}

/** How this page can reach a real printer. Chrome's own route does not work on a Mac, so the helper comes first. */
const route: Promise<'mac' | 'serial' | null> = macLinkSupported().then((mac) => (mac ? 'mac' : webSerialSupported() ? 'serial' : null))
void route.then((found) => set({ reachable: found !== null }))

const RESTART = 'Turn it off, wait 10 seconds, turn it on, and try again once its light settles. Keep Design Space closed on every device, including phones.'
const LINK_PROBLEMS: Record<string, string> = {
  'not-paired': 'No paired StickerPix was found. Pair it in System Settings, under Bluetooth, then try again.',
  unreachable: 'The StickerPix is out of reach or turned off. Turn it on, move it closer, then try again.',
  // Usually the printer no longer recognises the key this Mac saved. macOS hides that from apps, so it looks like silence.
  'no-answer': 'The StickerPix is not accepting its saved pairing with this Mac. In System Settings, under Bluetooth, click the "i" next to StickerPix and choose Forget This Device. Turn the StickerPix off for 10 seconds and on again, pair it there, then come back and connect.',
  busy: 'The StickerPix is already connected in another tab. Close that tab, then try again.',
  'not-allowed': 'macOS is blocking Bluetooth. Open System Settings, then Privacy & Security, then Bluetooth, and allow the app that started Puffy Prints (such as Terminal).',
}

function explainConnectError(error: unknown): string | null {
  if (!(error instanceof Error)) return String(error)
  if (error instanceof MacLinkError && LINK_PROBLEMS[error.code]) return LINK_PROBLEMS[error.code]
  // Closing Chrome's picker without choosing is not a problem.
  if (error.name === 'NotFoundError') return null
  if (error.name === 'InvalidStateError') return 'The connection is already open. Close other tabs running this app, then try again.'
  if (error.name === 'NetworkError' || error.name === 'TimeoutError') {
    return 'The machine did not accept the connection. Wake it with its power button, quit Design Space on every device, then try again.'
  }
  if (error instanceof PrinterTimeout) {
    return `The StickerPix connected but did not answer. ${RESTART}`
  }
  return `Could not connect: ${error.message}`
}

export async function connect(kind: 'machine' | 'practice') {
  if (get().link !== 'off') return
  set({ link: 'connecting', error: null, simulated: kind === 'practice' })
  try {
    const transport = kind === 'practice' ? new SimulatedPrinter({ speed: 4 })
      : (await route) === 'mac' ? new MacLinkTransport() : await WebSerialTransport.choose()
    session = await PrinterSession.connect(transport)
    session.onDisconnect = () => {
      session = null
      set({ link: 'off', status: null, error: 'The machine disconnected.' })
    }
    set({ link: 'on', status: await session.status() })
  } catch (error) {
    await session?.close()
    session = null
    set({ link: 'off', status: null, error: explainConnectError(error) })
  }
}

export async function disconnect() {
  await session?.close()
  session = null
  set({ link: 'off', status: null, error: null })
}

export async function refreshStatus() {
  if (!session || (get().job && !get().job?.result)) return
  try {
    set({ status: await session.status(), error: null })
  } catch (error) {
    set({ error: error instanceof Error ? error.message : String(error) })
  }
}

export async function printFiles(files: PrintFiles, copies: number) {
  if (!session || (get().job && !get().job?.result)) return
  set({ job: { event: null, result: null, copies } })
  const finish = (result: JobResult) => set({ job: { ...get().job!, result } })
  try {
    await runJob(session, { jpeg: files.jpeg, plt: files.plt, copies }, (event) => set({ job: { event, result: null, copies } }))
    finish({ kind: 'done' })
  } catch (error) {
    finish({ kind: error instanceof JobUnknown ? 'unknown' : 'failed', message: error instanceof Error ? error.message : String(error) })
  }
  await refreshStatus()
}

export const clearJob = () => {
  if (get().job?.result) set({ job: null })
}
