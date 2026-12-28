import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { createLinkHandler, Helper } from '../mac-link/server'

/** Stands in for the Bluetooth helper: opens, echoes what it is sent, and closes when asked. */
const ECHO = `
const out = (t, b = Buffer.alloc(0)) => { const h = Buffer.alloc(5); h.write(t); h.writeUInt32BE(b.length, 1); process.stdout.write(Buffer.concat([h, b])) }
let p = Buffer.alloc(0)
process.stdin.on('data', (d) => { p = Buffer.concat([p, d]); while (p.length >= 5 && p.length >= 5 + p.readUInt32BE(1)) { const n = 5 + p.readUInt32BE(1); const t = String.fromCharCode(p[0]); const b = p.subarray(5, n); p = p.subarray(n); if (t === 'C') process.exit(0); out('D', b); out('A') } })
process.stdin.on('end', () => process.exit(0))
out('O', Buffer.from('StickerPix'))`
const REFUSES = `const b = Buffer.from('no-answer\\nrefused'); const h = Buffer.alloc(5); h.write('E'); h.writeUInt32BE(b.length, 1); process.stdout.write(Buffer.concat([h, b]))`

const servers: Server[] = []
afterEach(() => { servers.splice(0).forEach((server) => { server.closeAllConnections(); server.close() }) })

async function serve(script: string) {
  const started: Helper[] = []
  const { handle } = createLinkHandler(async () => { const helper = new Helper(process.execPath, ['-e', script]); started.push(helper); return helper })
  const server = createServer((req, res) => { req.url = req.url!.replace('/mac-link', ''); void handle(req, res) })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const call = (method: string, path: string, body?: Buffer, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) => {
    const req = request({ port, host: '127.0.0.1', method, path: `/mac-link${path}`, headers })
    const answer = new Promise<{ status: number; heard: Buffer[]; done: Promise<string> }>((resolve, reject) => {
      req.on('error', reject)
      req.on('response', (res) => {
        const heard: Buffer[] = []
        res.on('data', (part) => heard.push(part))
        res.on('error', () => undefined)
        const done = new Promise<string>((finish) => res.on('close', () => finish(Buffer.concat(heard).toString('latin1'))))
        resolve({ status: res.statusCode!, heard, done })
      })
    })
    req.end(body)
    return { answer, drop: () => req.destroy() }
  }
  return { call, started }
}

it('carries bytes both ways unchanged and closes cleanly', async () => {
  const { call } = await serve(ECHO)
  const stream = await call('GET', '/stream').answer
  expect(stream.status).toBe(200)
  const sent = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) % 256))
  expect((await call('POST', '/write', sent).answer).status).toBe(200)
  expect((await call('POST', '/close').answer).status).toBe(200)
  expect(await stream.done).toBe(sent.toString('latin1'))
})

it('refuses other websites and unknown hosts', async () => {
  const { call, started } = await serve(ECHO)
  const strangers: Record<string, string>[] = [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, {}, { 'sec-fetch-site': 'same-origin', host: 'evil.example' }]
  for (const headers of strangers) {
    for (const [method, path] of [['GET', '/stream'], ['POST', '/write'], ['GET', '']]) {
      expect((await call(method, path, undefined, headers).answer).status).toBe(403)
    }
  }
  expect(started).toHaveLength(0)
})

it('allows one connection, and frees the printer when the page goes away', async () => {
  const { call, started } = await serve(ECHO)
  const first = call('GET', '/stream')
  expect((await first.answer).status).toBe(200)
  const second = await call('GET', '/stream').answer
  expect([second.status, JSON.parse(await second.done).code]).toEqual([502, 'busy'])
  first.drop()
  await started[0].exited
  expect((await call('GET', '/stream').answer).status).toBe(200)
})

it('passes on why a connection failed', async () => {
  const { call } = await serve(REFUSES)
  const answer = await call('GET', '/stream').answer
  expect([answer.status, JSON.parse(await answer.done)]).toEqual([502, { code: 'no-answer', detail: 'refused' }])
  expect((await call('POST', '/write', Buffer.from('x')).answer).status).toBe(502)
})
