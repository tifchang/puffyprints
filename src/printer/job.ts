import { sleep } from './clock'
import { estimateSeconds } from './plt'
import { RASTER } from './profile'
import { PrinterRejected, splitUpload, type PrinterSession } from './session'
import { PAPER_NEAR_BLADE, parseAlerts, STAGES } from './status'

export const MAX_COPIES = 36
const POLL_MS = 2000

/** The only media settings documented for this machine: 4 x 7 sticker sheets, print and cut. */
const STICKER_SHEET = { 'job-type': 600, 'media-size': 5013, 'media-type': 2030 } as const

export interface PrintJob {
  jpeg: Uint8Array
  plt: Uint8Array
  copies: number
}

export type JobEvent =
  | { type: 'sending'; sent: number; total: number }
  | { type: 'stage'; code: number; label: string; copy: number; copies: number; cutsDone: number; alerts: string[]; removeSheet: boolean; secondsLeft: number | null }

/** The job may be running even though we can no longer see it. */
export class JobUnknown extends Error {}
export class JobFailed extends Error {}

export function jpegSize(data: Uint8Array): { width: number; height: number; progressive: boolean } {
  if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error('Not a JPEG')
  for (let i = 2; i + 9 < data.length; ) {
    if (data[i] !== 0xff) throw new Error('Damaged JPEG')
    const marker = data[i + 1]
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: (data[i + 5] << 8) | data[i + 6], width: (data[i + 7] << 8) | data[i + 8], progressive: marker !== 0xc0 }
    }
    i += 2 + ((data[i + 2] << 8) | data[i + 3])
  }
  throw new Error('Damaged JPEG')
}

export function jobParameters({ jpeg, plt, copies }: PrintJob, stem: string) {
  if (!Number.isInteger(copies) || copies < 1 || copies > MAX_COPIES) throw new Error(`Copies must be from 1 to ${MAX_COPIES}`)
  const entry = (method: string, extension: string, format: number, size: number) => ({
    id: 0,
    method,
    params: {
      copies, 'document-format': format, 'document-name': `${stem}.${extension}`, filePath: `${stem}.${extension}`,
      'file-size': size, ...STICKER_SHEET,
    },
    'spec-type': 0,
  })
  return [entry('print-job', 'jpg', 9, jpeg.length), entry('cut-job', 'plt', 18, plt.length)]
}

function finished(session: PrinterSession, jobId: number): number | null {
  for (const { method, params } of [...session.notifications].reverse()) {
    if (method === 'event.combo-job-finish' && params?.['job-id'] === jobId) {
      const state = params['job-state']
      if (state === 7 || state === 8 || state === 9) return state
    }
  }
  return null
}

function settle(state: number) {
  if (state === 9) return
  throw new JobFailed(state === 8 ? 'The job was cancelled at the machine.' : 'The machine reported that the job failed.')
}

/** Send one sheet and follow it until the machine confirms the result. */
export async function runJob(session: PrinterSession, job: PrintJob, onEvent: (event: JobEvent) => void, pollMs = POLL_MS): Promise<void> {
  const size = jpegSize(job.jpeg)
  if (size.width !== RASTER.width || size.height !== RASTER.height || size.progressive) {
    throw new Error('The print image has the wrong format')
  }
  const estimate = estimateSeconds(job.plt).total
  const parameters = jobParameters(job, `sheet_${Date.now().toString(36)}`)
  // The cutter file goes first, then the image.
  const data = new Uint8Array(job.plt.length + job.jpeg.length)
  data.set(job.plt)
  data.set(job.jpeg, job.plt.length)
  const chunks = splitUpload(data)

  const [state] = await session.properties(['printer-state'])
  if (Number(state) !== 20) throw new Error('The machine is busy or needs attention. Check it, then try again.')

  let jobId: number
  try {
    const { result } = await session.request('combo-job', parameters)
    jobId = Number((result as Record<string, unknown> | undefined)?.['job-id'])
  } catch (error) {
    if (error instanceof PrinterRejected) throw error
    throw new JobUnknown('The machine did not confirm the job. Check it before printing again.', { cause: error })
  }
  if (!Number.isInteger(jobId) || jobId <= 0) throw new Error('The machine did not accept the job')

  try {
    await session.sendFile(chunks, jobId, (sent) => onEvent({ type: 'sending', sent, total: chunks.length }), () => sleep(10))
    await monitor(session, jobId, job.copies, estimate, onEvent, pollMs)
  } catch (error) {
    const late = finished(session, jobId)
    if (late !== null) return settle(late)
    if (error instanceof JobFailed) throw error
    const detail = error instanceof Error ? error.message : String(error)
    throw new JobUnknown(`Lost track of the job (${detail}). It may still be running, so check the machine before printing again.`, { cause: error })
  }
}

async function monitor(session: PrinterSession, jobId: number, copies: number, estimate: number, onEvent: (event: JobEvent) => void, pollMs: number) {
  const deadline = Date.now() + 15 * 60_000 * copies
  let copy = 0
  let copyStarted = Date.now()
  let previous = Date.now()
  let paused = 0
  while (Date.now() < deadline) {
    const early = finished(session, jobId)
    if (early !== null) return settle(early)
    const { result } = await session.request('get-job-info', { 'job-id': jobId })
    const info = Array.isArray(result) ? (result.find((row) => row?.['job-id'] === jobId) as Record<string, unknown> | undefined) : undefined
    if (!info) throw new Error('no status for this job')
    const jobState = Number(info['job-state'])
    if (jobState >= 7) return settle(jobState)
    const [, stage, rawAlerts] = await session.properties(['printer-state', 'printer-sub-state', 'printer-state-alerts'])
    const alerts = parseAlerts(rawAlerts)
    const now = Date.now()
    const page = Number(info['printing-page-number']) || 0
    if (page > copy) {
      copy = page
      copyStarted = now
      paused = 0
    }
    const waiting = alerts.codes.length > 0 || [1, 4, 5, 6].includes(jobState)
    if (waiting) paused += now - previous
    previous = now
    const code = Number(stage)
    onEvent({
      type: 'stage', code, label: STAGES[code] ?? 'Working', copy, copies,
      cutsDone: Number(info['cutting-progress']) || 0,
      alerts: alerts.messages,
      removeSheet: alerts.codes.includes(PAPER_NEAR_BLADE),
      secondsLeft: waiting || copy === 0 ? null : Math.max(0, Math.round(estimate - (now - copyStarted - paused) / 1000)),
    })
    await sleep(pollMs)
  }
  throw new Error('the machine took too long')
}
