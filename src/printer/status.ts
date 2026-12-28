export const DEVICE_STATES: Record<number, string> = {
  10: 'Starting up', 20: 'Ready', 30: 'Asleep', 40: 'Working', 50: 'Shutting down', 60: 'Needs attention',
}

export const STAGES: Record<number, string> = {
  2000: 'Getting ready', 3015: 'Preparing', 3016: 'Reading the design', 3017: 'Feeding the sheet',
  3018: 'Printing yellow', 3019: 'Printing magenta', 3020: 'Printing cyan', 3021: 'Adding the protective layer',
  3025: 'Returning the sheet', 3028: 'Moving to the cutter', 3029: 'Finding the edge', 3030: 'Cutting', 3031: 'Lifting the blade',
}

const ALERTS: Record<number, string> = {
  5401: 'Add paper to the tray.',
  7001: 'The cover is open. Close it to continue.',
  7101: 'The tray is out of paper.',
  7102: 'The loaded paper does not match the job. Load 4 x 7 sticker sheets.',
  7103: 'The paper did not load. Reseat the sheets in the tray.',
  7104: 'Paper jam. Clear it without pulling against the rollers.',
  7105: 'The paper is the wrong length. Load 4 x 7 sticker sheets.',
  7106: 'The sheet did not eject.',
  7107: 'There is a problem with the paper.',
  7108: 'The paper tray is missing.',
  7110: 'The machine cannot detect the paper.',
  7111: 'The paper is the wrong size. Load 4 x 7 sticker sheets.',
  7112: 'The sheet was not removed correctly.',
  7113: 'The machine cannot detect the paper.',
  7201: 'The ink cartridge is used up. Replace it.',
  7203: 'The ink cartridge is missing.',
  7204: 'The machine cannot read the ink cartridge position.',
  7205: 'The machine cannot read the ink cartridge position.',
  7208: 'The machine cannot read the ink cartridge position.',
  7301: 'The machine reports a hardware fault.',
  7309: 'The machine is too cold to print.',
  7310: 'The machine is too hot. Let it cool down.',
  8401: 'Take the finished sheet out so the machine can carry on.',
  8402: 'Paper jam at the cutter.',
  8403: 'A sheet is stuck partway through.',
  8404: 'The cutter did not return to its start position.',
  8405: 'The sheet did not pass to the cutter.',
  8406: 'The cutter did not pick up the sheet.',
  8407: 'The cutter did not pick up the sheet.',
  8408: 'The cutter cannot find its start position.',
  8409: 'The paper feed stalled.',
  8410: 'The cutter stalled.',
  8411: 'The cutter did not eject the sheet.',
  8412: 'The cutter sensor is blocked.',
  8413: 'The cutter stalled.',
}

export const PAPER_NEAR_BLADE = 8401

/** The printer reports alerts as ":warnings:error"; zero means none. */
export function parseAlerts(raw: unknown): { codes: number[]; messages: string[] } {
  const match = typeof raw === 'string' ? /^:(\d+(?:,\d+)*):(\d+)$/.exec(raw) : null
  if (!match) return { codes: [], messages: [`The printer sent an alert this app does not recognise (${String(raw)}).`] }
  const codes = [...match[1].split(','), match[2]].map(Number).filter(Boolean)
  return { codes, messages: [...new Set(codes.map((code) => ALERTS[code] ?? `The printer reported code ${code}.`))] }
}

export interface PrinterStatus {
  state: number
  stateLabel: string
  alerts: string[]
  model: string
  firmware: string
  /** null when the printer does not say, for example with no cartridge fitted. */
  printsLeft: number | null
}
