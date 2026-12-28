/**
 * Runs the Mac Bluetooth helper for the page. Chrome on macOS can list a paired
 * StickerPix but never finishes opening it, so the page talks to these local addresses instead:
 *   GET  /mac-link         whether this computer can use the helper
 *   GET  /mac-link/stream  connects, then streams everything the printer says
 *   POST /mac-link/write   sends bytes; answers once they have left the Mac
 *   POST /mac-link/close   disconnects
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Plugin } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const SOURCES = [join(here, 'main.m'), join(here, 'Info.plist')]
const BINARY = join(here, '../node_modules/.cache/puffy-prints/mac-link')
/** Far above any message the app sends. */
const MAX_WRITE_BYTES = 1 << 20

/** Compiles the helper the first time, and again whenever its source changes. */
async function buildHelper(): Promise<string> {
  const changed = Math.max(...SOURCES.map((path) => statSync(path).mtimeMs))
  if (existsSync(BINARY) && statSync(BINARY).mtimeMs > changed) return BINARY
  mkdirSync(dirname(BINARY), { recursive: true })
  await promisify(execFile)('clang', [
    '-O2', '-fobjc-arc', SOURCES[0], '-o', BINARY, '-framework', 'Foundation', '-framework', 'IOBluetooth',
    '-sectcreate', '__TEXT', '__info_plist', SOURCES[1],
  ])
  return BINARY
}

class LinkError extends Error {
  constructor(readonly code: string, detail: string) { super(detail) }
}

/** One running helper, which is one connection to the printer. */
export class Helper {
  onData: (bytes: Buffer) => void = () => undefined
  readonly exited: Promise<void>
  private readonly child: ChildProcess
  private readonly acks: { resolve: () => void; reject: (reason: Error) => void }[] = []
  private pending: Buffer = Buffer.alloc(0)
  private failure: LinkError | null = null
  private opened: { resolve: () => void; reject: (reason: Error) => void } | null = null

  constructor(command: string, args: string[] = []) {
    this.child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    this.child.stdin!.on('error', () => undefined) // The exit below reports it.
    this.child.stdout!.on('data', (bytes: Buffer) => this.read(bytes))
    this.exited = new Promise((resolve) => {
      const end = (error: LinkError) => {
        this.failure ??= error
        this.opened?.reject(this.failure)
        this.acks.splice(0).forEach(({ reject }) => reject(this.failure!))
        resolve()
      }
      this.child.on('error', (error) => end(new LinkError('helper', error.message)))
      // macOS aborts a program that may not use Bluetooth.
      this.child.on('close', (_code, signal) => end(new LinkError(signal === 'SIGABRT' ? 'not-allowed' : 'lost', 'The helper stopped')))
    })
  }

  open(): Promise<void> {
    if (this.failure) return Promise.reject(this.failure)
    return new Promise((resolve, reject) => { this.opened = { resolve, reject } })
  }

  write(bytes: Buffer): Promise<void> {
    if (this.failure) return Promise.reject(this.failure)
    return new Promise((resolve, reject) => {
      this.acks.push({ resolve, reject })
      this.send('W', bytes)
    })
  }

  async close(): Promise<void> {
    this.send('C')
    // The helper leaves within about 3 seconds. Stop it if it is stuck.
    const timer = setTimeout(() => this.child.kill(), 5000)
    await this.exited
    clearTimeout(timer)
  }

  private send(type: string, payload: Buffer = Buffer.alloc(0)) {
    const head = Buffer.alloc(5)
    head.write(type, 0, 'latin1')
    head.writeUInt32BE(payload.length, 1)
    if (this.child.stdin!.writable) this.child.stdin!.write(Buffer.concat([head, payload]))
  }

  private read(bytes: Buffer) {
    this.pending = Buffer.concat([this.pending, bytes])
    while (this.pending.length >= 5) {
      const end = 5 + this.pending.readUInt32BE(1)
      if (this.pending.length < end) return
      const type = String.fromCharCode(this.pending[0])
      const payload = this.pending.subarray(5, end)
      this.pending = this.pending.subarray(end)
      if (type === 'O') this.opened?.resolve()
      if (type === 'D') this.onData(payload)
      if (type === 'A') this.acks.shift()?.resolve()
      if (type === 'E') {
        const [code, ...detail] = payload.toString().split('\n')
        this.failure = new LinkError(code, detail.join('\n'))
        this.opened?.reject(this.failure)
      }
    }
  }
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request) {
    size += part.length
    if (size > MAX_WRITE_BYTES) throw new LinkError('helper', 'Message too large')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

/** Other websites can send requests to this computer too, and must not reach the printer. */
function fromThisApp({ headers }: IncomingMessage): boolean {
  const host = (headers.host ?? '').replace(/:\d+$/, '')
  return (host === 'localhost' || host === '127.0.0.1') && headers['sec-fetch-site'] === 'same-origin'
}

export function createLinkHandler(start: () => Promise<Helper>, supported = true) {
  let current: Helper | null = null
  let leaving: Promise<void> = Promise.resolve()
  let starting = false

  const leave = () => {
    const helper = current
    current = null
    if (helper) leaving = helper.close()
    return leaving
  }

  async function stream(response: ServerResponse) {
    if (current || starting) throw new LinkError('busy', 'Already connected')
    starting = true
    let helper: Helper
    try {
      // A page that was just reloaded may still be letting go of the printer.
      await leaving
      helper = await start()
      current = helper
    } finally {
      starting = false
    }
    let gone = false
    response.on('close', () => { gone = true; if (current === helper) void leave() })
    helper.onData = (bytes) => { response.write(bytes) }
    void helper.exited.then(() => {
      if (current === helper) current = null
      if (response.headersSent) response.end()
    })
    await helper.open()
    if (gone) return
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
    response.flushHeaders()
  }

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const route = `${request.method} ${(request.url ?? '').split('?')[0].replace(/\/$/, '')}`
    const reply = (status: number, body: object) => {
      if (response.headersSent || response.destroyed) return
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }
    if (!fromThisApp(request)) return reply(403, { code: 'forbidden' })
    try {
      if (route === 'GET ') reply(200, { supported })
      else if (route === 'GET /stream') await stream(response)
      else if (route === 'POST /write') {
        const bytes = await readBody(request)
        if (!current) throw new LinkError('lost', 'Not connected')
        await current.write(bytes)
        reply(200, {})
      } else if (route === 'POST /close') {
        await leave()
        reply(200, {})
      } else reply(404, { code: 'unknown' })
    } catch (error) {
      const known = error instanceof LinkError
      reply(502, { code: known ? error.code : 'helper', detail: error instanceof Error ? error.message : String(error) })
    }
  }
  return { handle, leave }
}

export function macLink(): Plugin {
  const install = (server: { middlewares: { use: (path: string, handler: (request: IncomingMessage, response: ServerResponse) => void) => void }; httpServer: { on: (event: 'close', listener: () => void) => unknown } | null }) => {
    const { handle, leave } = createLinkHandler(async () => new Helper(await buildHelper()), process.platform === 'darwin')
    server.middlewares.use('/mac-link', (request, response) => void handle(request, response))
    server.httpServer?.on('close', () => void leave())
  }
  return { name: 'puffy-prints-mac-link', configureServer: install, configurePreviewServer: install }
}
