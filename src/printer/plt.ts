/** Cutter files: absolute moves, U = travel with the blade up, D = cut. */
import { PLT_HEADER_PREFIX, PLT_TRAILER, SHEET, toCutter, type Path, type Point } from './profile'

export interface CutSettings {
  /** 39 is what Cricut's own app sent in the reference job. */
  pressure: number
}

export const DEFAULT_CUT_SETTINGS: CutSettings = { pressure: 39 }

/** Hard limits, whatever the settings say. High enough to separate a sticker, too low to cut the backing. */
export const PRESSURE_LIMITS = [30, 48] as const

const samePoint = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1]

export function signedArea(path: Path): number {
  let twice = 0
  for (let i = 1; i < path.length; i++) twice += path[i - 1][0] * path[i][1] - path[i][0] * path[i - 1][1]
  return twice / 2
}

function assertCuttable(path: Path) {
  if (path.length < 4 || !samePoint(path[0], path[path.length - 1])) throw new Error('Cut outlines must be closed')
  for (const [x, y] of path) {
    if (!(x >= 0 && x <= SHEET.width && y >= 0 && y <= SHEET.height)) {
      throw new Error('A cut outline extends outside the sheet')
    }
  }
}

function dedupe(points: Point[]): Point[] {
  return points.filter((point, i) => i === 0 || !samePoint(point, points[i - 1]))
}

/** Outlines are closed paths in design millimetres: the first point equals the last. */
export function makePlt(paths: Path[], settings: CutSettings = DEFAULT_CUT_SETTINGS): Uint8Array {
  if (!paths.length) throw new Error('There is nothing to cut on this sheet')
  const [lowest, highest] = PRESSURE_LIMITS
  const tokens = [`${PLT_HEADER_PREFIX} KP${Math.round(Math.min(highest, Math.max(lowest, settings.pressure)))}`]
  for (const path of paths) {
    assertCuttable(path)
    const outline = dedupe(path.map(toCutter))
    if (new Set(outline.map(String)).size < 3 || !signedArea(outline)) {
      throw new Error('A cut outline is too small for the cutter')
    }
    const [first] = outline
    tokens.push(`U${first[0]},${first[1]}`)
    // The proven files repeat the first and last points.
    for (const [x, y] of [first, ...outline.slice(1), outline[outline.length - 1]]) tokens.push(`D${x},${y}`)
  }
  return new TextEncoder().encode(tokens.join(' ') + PLT_TRAILER)
}

export interface ParsedStroke {
  pressure: number
  points: Path
}

/** Read a cutter file back. The preview and simulator use this, so they show what is really sent. */
export function parsePlt(data: Uint8Array): ParsedStroke[] {
  const text = new TextDecoder().decode(data)
  if (!text.startsWith(PLT_HEADER_PREFIX + ' KP') || !text.endsWith(PLT_TRAILER)) throw new Error('Unsupported cutter file')
  const body = text.slice(PLT_HEADER_PREFIX.length + 1, -PLT_TRAILER.length)
  const strokes: ParsedStroke[] = []
  let pressure = 0
  for (const token of body.split(' ')) {
    const match = /^(?:KP(\d+)|([UD])(\d+),(\d+))$/.exec(token)
    if (!match) throw new Error(`Invalid cutter command: ${token}`)
    if (match[1]) {
      pressure = Number(match[1])
      continue
    }
    if (match[2] === 'U') strokes.push({ pressure, points: [] })
    const stroke = strokes[strokes.length - 1]
    if (!stroke) throw new Error('Cutter file cuts before positioning the blade')
    stroke.points.push([Number(match[3]), Number(match[4])])
  }
  return strokes
}

/** Printing is a fixed 113 s or so; cutting scales with blade travel. From crycut's timed runs. */
export function estimateSeconds(plt: Uint8Array): { print: number; cut: number; total: number } {
  const strokes = parsePlt(plt)
  let length = 0
  for (const { points } of strokes) {
    for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  }
  const print = 113.3
  const cut = 0.5 * strokes.length + (96.5 * length) / 123600
  return { print, cut, total: print + cut }
}
