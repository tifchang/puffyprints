import type { Transport, TransportHandlers } from './transport'

/** Bluetooth's standard Serial Port service. Chrome wants it in lowercase. */
const SERIAL_PORT_SERVICE = '00001101-0000-1000-8000-00805f9b34fb'

export const webSerialSupported = () => typeof navigator !== 'undefined' && 'serial' in navigator

export class WebSerialTransport implements Transport {
  readonly label = 'StickerPix'
  readonly simulated = false
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  private closing = false

  private constructor(private readonly port: SerialPort) {}

  /** Shows Chrome's device picker. Must be called from a click. */
  static async choose(): Promise<WebSerialTransport> {
    const port = await navigator.serial.requestPort({
      filters: [{ bluetoothServiceClassId: SERIAL_PORT_SERVICE }],
    })
    return new WebSerialTransport(port)
  }

  async open({ onData, onClose }: TransportHandlers): Promise<void> {
    // The baud rate is required by the API and ignored over Bluetooth.
    await this.port.open({ baudRate: 115200, bufferSize: 65536 })
    const { readable, writable } = this.port
    if (!readable || !writable) throw new Error('The printer connection opened without a data channel')
    this.writer = writable.getWriter()
    this.reader = readable.getReader()
    void this.pump(this.reader, onData, onClose)
  }

  private async pump(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    onData: TransportHandlers['onData'],
    onClose: TransportHandlers['onClose'],
  ) {
    let failure: Error | undefined
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        if (value) onData(value)
      }
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error))
    }
    reader.releaseLock()
    if (!this.closing) onClose(failure)
  }

  async write(bytes: Uint8Array): Promise<void> {
    if (!this.writer) throw new Error('The printer is not connected')
    await this.writer.ready
    await this.writer.write(bytes)
  }

  async close(): Promise<void> {
    this.closing = true
    // Each step fails harmlessly if the printer has already gone away.
    await this.reader?.cancel().catch(() => undefined)
    this.writer?.releaseLock()
    await this.port.close().catch(() => undefined)
    this.reader = null
    this.writer = null
  }
}
