/** Packet framing, encryption and key exchange. No I/O in this file. */
import { ecb } from '@noble/ciphers/aes.js'

export const CHANNEL = { json: 1, file: 2, handshake: 0xff } as const
const START = 0x7e
const HEADER_BYTES = 20
const AES_FLAG = 5 << 10
const FILE_FLAG = 0x2000

const ascii = (text: string) => new TextEncoder().encode(text)
const fromAscii = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/** AES-ECB, padding with zeros to 16 bytes. An aligned payload gets no extra block. */
export function encrypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  const padded = new Uint8Array(Math.ceil(data.length / 16) * 16)
  padded.set(data)
  return ecb(key, { disablePadding: true }).encrypt(padded)
}

export function decrypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  if (data.length % 16) throw new Error('Encrypted payload is not a multiple of 16 bytes')
  return ecb(key, { disablePadding: true }).decrypt(data)
}

export interface FrameOptions {
  channel?: number
  sequence?: number
  encrypted?: boolean
  fragments?: number
  fragment?: number
  file?: boolean
}

function checksum(packet: Uint8Array, end: number): number {
  let sum = 0
  for (let i = 1; i < end; i++) sum += packet[i]
  return sum & 0xff
}

export function encodeFrame(command: number, body: Uint8Array, options: FrameOptions = {}): Uint8Array {
  if (body.length > 1023) throw new Error('Payload exceeds the single-frame limit')
  const { channel = CHANNEL.handshake, sequence = 0, encrypted = false, fragments = 0, fragment = 0, file = false } = options
  const packet = new Uint8Array(HEADER_BYTES + body.length + 2)
  const view = new DataView(packet.buffer)
  packet.set([START, 0x64, 0, channel, command, file ? 2 : 3])
  view.setUint32(10, sequence, true)
  view.setUint16(14, fragments, true)
  view.setUint16(16, fragment, true)
  view.setUint16(18, body.length | (encrypted ? AES_FLAG : 0) | (file ? FILE_FLAG : 0), true)
  packet.set(body, HEADER_BYTES)
  packet[packet.length - 2] = checksum(packet, packet.length - 2)
  packet[packet.length - 1] = START
  return packet
}

export interface Frame {
  channel: number
  command: number
  sequence: number
  fragments: number
  fragment: number
  encrypted: boolean
  body: Uint8Array
}

/** Splits a byte stream into checked frames. Reads can split or join packets. */
export class FrameReader {
  private buffer = new Uint8Array(0)

  push(chunk: Uint8Array): Frame[] {
    const joined = new Uint8Array(this.buffer.length + chunk.length)
    joined.set(this.buffer)
    joined.set(chunk, this.buffer.length)
    this.buffer = joined
    const frames: Frame[] = []
    for (let frame = this.next(); frame; frame = this.next()) frames.push(frame)
    return frames
  }

  private next(): Frame | null {
    const { buffer } = this
    if (buffer.length && buffer[0] !== START) throw new Error('Unexpected frame boundary')
    if (buffer.length < HEADER_BYTES) return null
    const view = new DataView(buffer.buffer, buffer.byteOffset)
    const flags = view.getUint16(18, true)
    const length = (flags & 1023) + HEADER_BYTES + 2
    if (buffer.length < length) return null
    const packet = buffer.slice(0, length)
    this.buffer = buffer.slice(length)
    if (packet[length - 1] !== START || packet[length - 2] !== checksum(packet, length - 2)) {
      throw new Error('Damaged packet from the printer')
    }
    if (packet[1] !== 0x64 || packet[2] !== 0) throw new Error('Unexpected protocol header')
    const cipher = (flags >> 10) & 7
    if (cipher !== 0 && cipher !== 5) throw new Error('Unknown response encryption')
    return {
      channel: packet[3],
      command: packet[4],
      sequence: view.getUint32(10, true),
      fragments: view.getUint16(14, true),
      fragment: view.getUint16(16, true),
      encrypted: cipher === 5,
      body: packet.slice(HEADER_BYTES, length - 2),
    }
  }
}

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n
  for (let b = base % modulus, e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % modulus
    b = (b * b) % modulus
  }
  return result
}

/** The session key is the uppercase hex TEXT of the shared secret, NUL padded to 16 bytes. */
export function sessionKey(shared: bigint): Uint8Array {
  const key = new Uint8Array(16)
  key.set(ascii(shared.toString(16).toUpperCase()))
  return key
}

function randomBelow(limit: bigint): bigint {
  const words = crypto.getRandomValues(new BigUint64Array(2))
  return ((words[0] << 64n) | words[1]) % limit
}

/** Answer the printer's 36-byte key-exchange greeting. */
export function answerKeyExchange(body: Uint8Array, secret?: bigint): { key: Uint8Array; reply: Uint8Array } {
  if (body.length !== 36) throw new Error('Unexpected key-exchange greeting')
  const hex = (start: number, end: number) => {
    const text = fromAscii(body.slice(start, end)).replace(/\0+$/, '')
    if (!/^[0-9a-f]+$/i.test(text)) throw new Error('Unexpected key-exchange parameters')
    return BigInt('0x' + text)
  }
  const generator = hex(0, 4)
  const modulus = hex(4, 20)
  const peer = hex(20, 36)
  if (generator !== 2n || modulus <= 4n || peer <= 0n || peer >= modulus) {
    throw new Error('Unexpected key-exchange parameters')
  }
  const own = secret ?? randomBelow(modulus - 4n) + 3n
  const key = sessionKey(modPow(peer, own, modulus))
  const publicText = modPow(generator, own, modulus).toString(16).toUpperCase().padStart(16, '0')
  const confirmation = encrypt(key, body.slice(4, 20))
  const reply = new Uint8Array(16 + confirmation.length)
  reply.set(ascii(publicText))
  reply.set(confirmation, 16)
  return { key, reply }
}

export const encodeJson = (value: unknown) => ascii(JSON.stringify(value))
export const decodeText = (bytes: Uint8Array) => fromAscii(bytes).replace(/\0+$/, '')
