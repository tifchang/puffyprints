/**
 * Sheet geometry for the StickerPix Print + Cut (model CSTP401).
 *
 * Three coordinate systems meet here:
 *   design  - 96 x 170 mm, origin top left. Everything in the editor uses this.
 *   raster  - the 1200 x 2100 px JPEG the machine prints.
 *   cutter  - the blade carriage's own units, with both axes swapped and reversed.
 *
 * The numbers are crycut's measured "stickerpix-v2" profile (public domain,
 * https://github.com/vavkamil/crycut). They were fitted on one machine.
 */
export type Point = readonly [x: number, y: number]
export type Path = Point[]

export const SHEET = { width: 96, height: 170 } as const
export const RASTER = { width: 1200, height: 2100 } as const

/**
 * The real "4 x 7" sheet in mm: Cricut's listed size, and the blank ends the machine leaves,
 * measured from a photo of one print (good to about 1 mm). Used only for the preview.
 */
export const PAPER = { width: 100, height: 195, blankTop: 15.5, blankBottom: 5.5 } as const

export const PIXEL_X = { scale: 11.695795937647613, offset: 34.6017949929146 }
export const PIXEL_Y = { scale: 11.674659518087138, offset: 57.134652123004514 }

const CUTTER_X_FROM_Y = { scale: -40.06691331923889, offset: 6961.794774992448 }
const CUTTER_Y_FROM_X = { scale: 40.14123760037788, offset: 92.97059518186143 }

export const PLT_HEADER_PREFIX = 'IN VER0.1.0'
export const PLT_TRAILER = ' U6476,0  @ '

export const toPixel = ([x, y]: Point): Point => [
  x * PIXEL_X.scale + PIXEL_X.offset,
  y * PIXEL_Y.scale + PIXEL_Y.offset,
]

export const toCutter = ([x, y]: Point): Point => [
  Math.round(y * CUTTER_X_FROM_Y.scale + CUTTER_X_FROM_Y.offset),
  Math.round(x * CUTTER_Y_FROM_X.scale + CUTTER_Y_FROM_X.offset),
]

export const fromCutter = ([cx, cy]: Point): Point => [
  (cy - CUTTER_Y_FROM_X.offset) / CUTTER_Y_FROM_X.scale,
  (cx - CUTTER_X_FROM_Y.offset) / CUTTER_X_FROM_Y.scale,
]
