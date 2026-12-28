import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { JobUnknown, jpegSize, runJob, type JobEvent } from '../src/printer/job'
import { PrinterSession } from '../src/printer/session'
import { SimulatedPrinter } from '../src/printer/simulator'
import { parseAlerts } from '../src/printer/status'

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const jpeg = fixture('sheet-print.jpg')
const plt = fixture('sheet-cut.plt')

describe.concurrent('talking to the machine', () => {
  it('reads status, then prints two copies and receives exactly what was sent', async () => {
    const printer = new SimulatedPrinter({ speed: 400 })
    const session = await PrinterSession.connect(printer)
    expect(await session.status()).toMatchObject({ state: 20, printsLeft: 35, alerts: [] })
    const events: JobEvent[] = []
    await runJob(session, { jpeg, plt, copies: 2 }, (event) => events.push(event), 50)
    expect(hex(printer.received!.plt)).toBe(hex(plt))
    expect(hex(printer.received!.jpeg)).toBe(hex(jpeg))
    expect(events.at(-1)?.type).toBe('stage')
    expect(await session.printsLeft()).toBe(33)
    await session.close()
  }, 30_000)

  it('never resends a job it lost track of', async () => {
    const printer = new SimulatedPrinter({ speed: 400, dropAfterSubmit: true })
    const session = await PrinterSession.connect(printer, 1000)
    await expect(runJob(session, { jpeg, plt, copies: 1 }, () => undefined)).rejects.toBeInstanceOf(JobUnknown)
    expect(printer.jobsAccepted).toBe(1)
  }, 40_000)

  it('explains alerts and keeps unknown codes visible', () => {
    expect(parseAlerts(':0:0')).toEqual({ codes: [], messages: [] })
    expect(parseAlerts(':8401:7104').messages).toHaveLength(2)
    expect(parseAlerts(':0:9999').messages[0]).toContain('9999')
  })

  it('reads JPEG size and rejects anything else', () => {
    expect(jpegSize(jpeg)).toEqual({ width: 1200, height: 2100, progressive: false })
    expect(() => jpegSize(plt)).toThrow()
  })
})
