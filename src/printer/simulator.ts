import { parsePlt } from './plt'
import { CHANNEL, decodeText, decrypt, encodeFrame, encodeJson, encrypt, FrameReader, modPow, sessionKey, type Frame } from './protocol'
import type { Transport, TransportHandlers } from './transport'

/** Stage codes with their share of printing time, from crycut's timed runs. */
const PRINT_STAGES: [number, number][] = [
  [3016, 10], [3015, 10], [3018, 15], [3025, 2], [3019, 17], [3025, 2], [3020, 17], [3021, 12], [3028, 13], [3029, 8],
]
const MODULUS = 0xe6969d3d495be32cn
const SECRET = 0x1234567890abcdn

export interface SimulatorOptions {
  /** 1 is real time. */
  speed?: number
  /** Raise this alert while cutting, for example ":0:7104" for a jam. */
  alert?: string
  /** Stop answering after the job is accepted. */
  dropAfterSubmit?: boolean
}

/** A stand-in StickerPix that speaks the real protocol, so the app can be tried without a machine. */
export class SimulatedPrinter implements Transport {
  readonly label = 'Practice printer'
  readonly simulated = true
  /** The bytes received for the last job, for tests. */
  received: { plt: Uint8Array; jpeg: Uint8Array } | null = null
  jobsAccepted = 0
  private handlers: TransportHandlers | null = null
  private readonly reader = new FrameReader()
  private key: Uint8Array | null = null
  private jobId = 41
  private printsLeft = 35
  private sizes = { plt: 0, jpeg: 0 }
  private copies = 1
  private chunks: Uint8Array[] = []
  private startedAt: number | null = null
  private cutCount = 0
  private finishedCounted = false

  constructor(private readonly options: SimulatorOptions = {}) {}

  async open(handlers: TransportHandlers) {
    this.handlers = handlers
  }

  async close() {
    this.handlers = null
  }

  async write(bytes: Uint8Array) {
    for (const frame of this.reader.push(bytes)) this.handle(frame)
  }

  private send(frame: Uint8Array) {
    // Split replies in two so the frame reader is always exercised.
    const middle = Math.floor(frame.length / 2)
    setTimeout(() => {
      this.handlers?.onData(frame.slice(0, middle))
      this.handlers?.onData(frame.slice(middle))
    }, 1)
  }

  private handle(frame: Frame) {
    if (frame.channel === CHANNEL.handshake) return this.handshake(frame)
    if (!this.key) throw new Error('Simulator: request before handshake')
    const body = decrypt(this.key, frame.body)
    if (frame.channel === CHANNEL.file) return this.receiveFragment(frame, body)
    const request = JSON.parse(decodeText(body)) as { id: number; method: string; params: unknown }
    const result = this.answer(request.method, request.params)
    if (result === undefined) return
    this.send(encodeFrame(7, encrypt(this.key, encodeJson({ result, id: request.id })), {
      channel: CHANNEL.json, sequence: 1, encrypted: true, fragments: 1, fragment: 1,
    }))
  }

  private handshake(frame: Frame) {
    const text = (value: string) => new TextEncoder().encode(value)
    if (frame.command === 0x10) {
      const body = new Uint8Array(36)
      body.set(text('2'))
      body.set(text(MODULUS.toString(16).toUpperCase()), 4)
      body.set(text(modPow(2n, SECRET, MODULUS).toString(16).toUpperCase().padStart(16, '0')), 20)
      this.send(encodeFrame(0x11, body))
    } else if (frame.command === 0x12) {
      const peer = BigInt('0x' + decodeText(frame.body.slice(0, 16)))
      const key = sessionKey(modPow(peer, SECRET, MODULUS))
      const proof = decodeText(decrypt(key, frame.body.slice(16)))
      const accepted = proof === MODULUS.toString(16).toUpperCase()
      if (accepted) this.key = key
      this.send(encodeFrame(0x13, text(accepted ? 'ok\0' : 'no\0')))
    }
  }

  private receiveFragment(frame: Frame, body: Uint8Array) {
    const jobId = new DataView(body.buffer, body.byteOffset).getUint32(0, true)
    if (jobId !== this.jobId || frame.fragment !== this.chunks.length + 1) throw new Error('Simulator: upload out of order')
    this.chunks.push(body.slice(4))
    if (frame.fragment < frame.fragments) return
    const total = this.sizes.plt + this.sizes.jpeg
    const data = new Uint8Array(this.chunks.reduce((sum, chunk) => sum + chunk.length, 0))
    let offset = 0
    for (const chunk of this.chunks) {
      data.set(chunk, offset)
      offset += chunk.length
    }
    this.received = { plt: data.slice(0, this.sizes.plt), jpeg: data.slice(this.sizes.plt, total) }
    this.cutCount = parsePlt(this.received.plt).length
    this.startedAt = Date.now()
  }

  private progress() {
    const printSeconds = 113
    const cutSeconds = 20 + this.cutCount
    if (this.startedAt === null) return { stage: 2000, page: 0, cuts: 0, done: false, alert: ':0:0' }
    const elapsed = ((Date.now() - this.startedAt) / 1000) * (this.options.speed ?? 1)
    const sheet = printSeconds + cutSeconds
    const removal = 6
    const page = Math.min(this.copies, Math.floor(elapsed / (sheet + removal)) + 1)
    const within = elapsed - (page - 1) * (sheet + removal)
    if (within >= sheet) {
      const done = page === this.copies
      return { stage: 3031, page, cuts: this.cutCount, done, alert: done ? ':0:0' : ':8401:0' }
    }
    if (within >= printSeconds) {
      const cuts = Math.floor(((within - printSeconds) / cutSeconds) * this.cutCount)
      return { stage: 3030, page, cuts, done: false, alert: this.options.alert ?? ':0:0' }
    }
    const weight = PRINT_STAGES.reduce((sum, [, share]) => sum + share, 0)
    let passed = 0
    for (const [stage, share] of PRINT_STAGES) {
      passed += (share / weight) * printSeconds
      if (within < passed) return { stage, page, cuts: 0, done: false, alert: ':0:0' }
    }
    return { stage: 3029, page, cuts: 0, done: false, alert: ':0:0' }
  }

  private answer(method: string, params: unknown): unknown {
    if (this.options.dropAfterSubmit && this.jobsAccepted) return undefined
    const progress = this.progress()
    if (method === 'get-prop') {
      const properties: Record<string, unknown> = {
        'printer-state': this.jobsAccepted && !this.finishedCounted ? '40' : '20',
        'printer-sub-state': String(progress.stage),
        'printer-state-alerts': progress.alert,
        'firmware-revision': 'practice',
        model: 'Practice printer',
        'ribbon-info': { 'ribbon-info': [0, 0, this.printsLeft, 0, 0, 0] },
      }
      return (params as string[]).map((name) => properties[name] ?? null)
    }
    if (method === 'combo-job') {
      const [print, cut] = params as { params: Record<string, number> }[]
      this.sizes = { jpeg: print.params['file-size'], plt: cut.params['file-size'] }
      this.copies = print.params.copies
      this.chunks = []
      this.startedAt = null
      this.finishedCounted = false
      this.jobsAccepted++
      return { 'job-id': ++this.jobId }
    }
    if (method === 'get-job-info') {
      if (progress.done && !this.finishedCounted) {
        this.finishedCounted = true
        this.printsLeft -= this.copies
      }
      return [{
        'job-id': this.jobId, 'job-state': progress.done ? 9 : 3, 'printing-page-number': progress.page,
        copies: this.copies, 'cutting-progress': progress.cuts, 'cut-contours': this.cutCount,
      }]
    }
    return []
  }
}
