import { answerKeyExchange, CHANNEL, decodeText, decrypt, encodeFrame, encodeJson, encrypt, FrameReader, type Frame } from './protocol'
import { DEVICE_STATES, parseAlerts, type PrinterStatus } from './status'
import type { Transport } from './transport'

export class PrinterTimeout extends Error {}
export class PrinterDisconnected extends Error {}
export class PrinterRejected extends Error {}

export interface Notification {
  method: string
  params?: Record<string, unknown>
}

const REQUEST_TIMEOUT_MS = 10_000
/** The printer is slow to answer the first message after connecting. */
const HANDSHAKE_TIMEOUT_MS = 20_000

/** One encrypted conversation with the printer. Requests run strictly one at a time. */
export class PrinterSession {
  readonly notifications: Notification[] = []
  onDisconnect: ((reason: Error) => void) | null = null
  private key: Uint8Array | null = null
  private readonly reader = new FrameReader()
  private readonly inbox: Frame[] = []
  private wake: (() => void) | null = null
  private failure: Error | null = null
  private requestId = 0
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(readonly transport: Transport, private readonly requestTimeoutMs: number) {}

  static async connect(transport: Transport, requestTimeoutMs = REQUEST_TIMEOUT_MS): Promise<PrinterSession> {
    const session = new PrinterSession(transport, requestTimeoutMs)
    await transport.open({
      onData: (bytes) => session.receive(bytes),
      onClose: (reason) => session.fail(new PrinterDisconnected(reason?.message ?? 'The printer closed the connection')),
    })
    try {
      await session.handshake()
    } catch (error) {
      await transport.close()
      throw error
    }
    return session
  }

  async close(): Promise<void> {
    this.onDisconnect = null
    this.fail(new PrinterDisconnected('Disconnected'))
    await this.transport.close()
  }

  private receive(bytes: Uint8Array) {
    try {
      this.inbox.push(...this.reader.push(bytes))
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
    }
    this.wake?.()
  }

  private fail(reason: Error) {
    if (this.failure) return
    this.failure = reason
    this.wake?.()
    this.onDisconnect?.(reason)
  }

  private async nextFrame(deadline: number): Promise<Frame> {
    for (;;) {
      const frame = this.inbox.shift()
      if (frame) return frame
      if (this.failure) throw this.failure
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new PrinterTimeout('The printer did not answer in time')
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      this.wake = null
    }
  }

  private async handshake() {
    const deadline = Date.now() + HANDSHAKE_TIMEOUT_MS
    await this.transport.write(encodeFrame(0x10, new TextEncoder().encode('hello')))
    const greeting = await this.nextFrame(deadline)
    if (greeting.channel !== CHANNEL.handshake || greeting.command !== 0x11) throw new Error('This device did not answer like a StickerPix')
    const { key, reply } = answerKeyExchange(greeting.body)
    await this.transport.write(encodeFrame(0x12, reply, { sequence: 1 }))
    const result = await this.nextFrame(deadline)
    if (result.channel !== CHANNEL.handshake || result.command !== 0x13 || decodeText(result.body) !== 'ok') {
      throw new PrinterRejected('The printer refused the connection')
    }
    this.key = key
  }

  /** Sends once. A timed-out request is never repeated, because the printer may have acted on it. */
  request(method: string, params: unknown): Promise<Record<string, unknown>> {
    const run = this.queue.then(() => this.exchange(method, params))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async exchange(method: string, params: unknown): Promise<Record<string, unknown>> {
    if (!this.key) throw new Error('Not connected')
    if (this.failure) throw this.failure
    const id = ++this.requestId
    const deadline = Date.now() + this.requestTimeoutMs
    const payload = encrypt(this.key, encodeJson({ id, method, params, 'spec-type': 1 }))
    await this.transport.write(
      encodeFrame(6, payload, { channel: CHANNEL.json, sequence: 1, encrypted: true, fragments: 1, fragment: 1 }),
    )
    for (;;) {
      const message = this.decode(await this.nextFrame(deadline))
      if (typeof message.method === 'string') {
        this.notifications.push(message as unknown as Notification)
        if (message.method === 'event.rpt_err') {
          throw new PrinterRejected(`The printer reported an error: ${JSON.stringify(message.params)}`)
        }
        continue
      }
      // Anything else is a late answer to an earlier request.
      if (message.id !== id) continue
      if ('error' in message) throw new PrinterRejected(`The printer refused "${method}": ${JSON.stringify(message.error)}`)
      return message
    }
  }

  private decode(frame: Frame): Record<string, unknown> {
    if (frame.command !== 7 || (frame.channel !== CHANNEL.json && frame.channel !== CHANNEL.file)) {
      throw new Error('Unexpected answer from the printer')
    }
    if (frame.fragments > 1) throw new Error('The printer sent a split answer, which this app does not support yet')
    const body = frame.encrypted && this.key ? decrypt(this.key, frame.body) : frame.body
    const message: unknown = JSON.parse(decodeText(body))
    if (typeof message !== 'object' || message === null) throw new Error('Unexpected answer from the printer')
    return message as Record<string, unknown>
  }

  async sendFile(fragments: Uint8Array[], jobId: number, onSent: (sent: number) => void, pause: () => Promise<void>): Promise<void> {
    const { key } = this
    if (!key) throw new Error('Not connected')
    for (const [index, frame] of encodeUpload(key, jobId, fragments).entries()) {
      if (this.failure) throw this.failure
      await this.transport.write(frame)
      onSent(index + 1)
      await pause()
    }
  }

  async properties(names: string[]): Promise<unknown[]> {
    const { result } = await this.request('get-prop', names)
    if (!Array.isArray(result) || result.length !== names.length) throw new Error('Unexpected answer from the printer')
    return result
  }

  async printsLeft(): Promise<number | null> {
    const [entry] = await this.properties(['ribbon-info'])
    const ribbon = (entry as Record<string, unknown> | null)?.['ribbon-info']
    const count = Array.isArray(ribbon) && ribbon.length === 6 ? Number(ribbon[2]) : NaN
    return Number.isInteger(count) && count >= 0 ? count : null
  }

  async status(): Promise<PrinterStatus> {
    const [state, , alerts] = await this.properties(['printer-state', 'printer-sub-state', 'printer-state-alerts'])
    const [firmware, model] = await this.properties(['firmware-revision', 'model'])
    const code = Number(state)
    return {
      state: code,
      stateLabel: DEVICE_STATES[code] ?? `State ${code}`,
      alerts: parseAlerts(alerts).messages,
      model: String(model),
      firmware: String(firmware),
      printsLeft: await this.printsLeft(),
    }
  }
}

export const CHUNK_BYTES = 892

export function splitUpload(data: Uint8Array): Uint8Array[] {
  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < data.length; offset += CHUNK_BYTES) chunks.push(data.subarray(offset, offset + CHUNK_BYTES))
  return chunks
}

export function encodeUpload(key: Uint8Array, jobId: number, chunks: Uint8Array[]): Uint8Array[] {
  if (!Number.isInteger(jobId) || jobId <= 0 || jobId > 0xffffffff) throw new Error('Invalid job number')
  if (chunks.length > 0xffff) throw new Error('The sheet is too large to send')
  return chunks.map((chunk, i) => {
    const body = new Uint8Array(4 + chunk.length)
    new DataView(body.buffer).setUint32(0, jobId, true)
    body.set(chunk, 4)
    return encodeFrame(6, encrypt(key, body), {
      channel: CHANNEL.file, sequence: i + 1, encrypted: true, fragments: chunks.length, fragment: i + 1, file: true,
    })
  })
}
