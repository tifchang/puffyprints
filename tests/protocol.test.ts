import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { jobParameters } from '../src/printer/job'
import { makePlt, parsePlt } from '../src/printer/plt'
import { fromCutter, type Path } from '../src/printer/profile'
import { answerKeyExchange, encodeFrame, FrameReader } from '../src/printer/protocol'
import { encodeUpload, splitUpload } from '../src/printer/session'

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const jpeg = fixture('sheet-print.jpg')
const plt = fixture('sheet-cut.plt')
const lines = new TextDecoder().decode(fixture('upload-frames.jsonl')).trim().split('\n').map((line) => JSON.parse(line))
const square = (x: number, y: number, size: number): Path => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]

describe('protocol', () => {
  it('matches all 713 independently built reference packets', () => {
    const data = new Uint8Array([...plt, ...jpeg])
    const frames = encodeUpload(new TextEncoder().encode('crycut-test-key!'), 42, splitUpload(data))
    const expected = lines.filter((line) => line.frame_hex)
    expect(expected).toHaveLength(713)
    expect(frames.map(hex)).toEqual(expected.map((line) => line.frame_hex))
  })

  it('builds the reference job request', () => {
    expect(jobParameters({ jpeg, plt, copies: 1 }, 'fixture-sheet')).toEqual(lines[0].json.params)
  })

  it('reassembles packets split at any byte, even with 0x7e in the payload', () => {
    const body = new Uint8Array([1, 0x7e, 2, 0x7e])
    const stream = new Uint8Array([...encodeFrame(7, body), ...encodeFrame(7, body)])
    for (let cut = 1; cut < stream.length; cut++) {
      const reader = new FrameReader()
      const frames = [...reader.push(stream.slice(0, cut)), ...reader.push(stream.slice(cut))]
      expect(frames.map((frame) => [...frame.body])).toEqual([[...body], [...body]])
    }
  })

  it('rejects a damaged packet', () => {
    const packet = encodeFrame(7, new Uint8Array([1, 2, 3]))
    packet[21] ^= 1
    expect(() => new FrameReader().push(packet)).toThrow(/Damaged/)
  })

  it('refuses malformed key exchanges', () => {
    expect(() => answerKeyExchange(new Uint8Array(35))).toThrow()
    expect(() => answerKeyExchange(new Uint8Array(36))).toThrow()
  })
})

describe('cutter files', () => {
  it('reproduces the reference file from its own outlines', () => {
    const paths = parsePlt(plt).map(({ points }) => points.map(fromCutter))
    expect(paths).toHaveLength(28)
    expect(new TextDecoder().decode(makePlt(paths))).toBe(new TextDecoder().decode(plt))
  })

  it('puts the top of the design at the high end of the cutter axis', () => {
    // Both reference projects once cut every sticker upside down.
    const [top] = parsePlt(makePlt([square(5, 5, 10)]))
    const [bottom] = parsePlt(makePlt([square(5, 150, 10)]))
    expect(top.points[0][0]).toBeGreaterThan(bottom.points[0][0])
  })

  it('refuses outlines that leave the sheet or are open', () => {
    expect(() => makePlt([square(90, 10, 10)])).toThrow(/outside/)
    expect(() => makePlt([square(9, 10, 10).slice(0, 4)])).toThrow(/closed/)
  })

  it('uses one pressure for the whole sheet and keeps it within limits', () => {
    for (const [asked, sent] of [[39, 39], [99, 48], [1, 30]]) {
      const text = new TextDecoder().decode(makePlt([square(5, 5, 20), square(40, 40, 20)], { pressure: asked }))
      expect(text.match(/KP\d+/g)).toEqual([`KP${sent}`])
    }
  })
})
