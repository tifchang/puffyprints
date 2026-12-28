import type { Transport, TransportHandlers } from './transport'

export class MacLinkError extends Error {
  constructor(readonly code: string, detail: string) { super(detail) }
}

/** Whether this page is served by a Mac that can reach the printer for it. See mac-link/server.ts. */
export async function macLinkSupported(): Promise<boolean> {
  try {
    const response = await fetch('/mac-link')
    return response.ok && (await response.json()).supported === true
  } catch {
    return false
  }
}

async function check(response: Response) {
  if (response.ok) return response
  const { code = 'helper', detail = '' } = await response.json().catch(() => ({}))
  throw new MacLinkError(code, detail)
}

export class MacLinkTransport implements Transport {
  readonly label = 'StickerPix'
  readonly simulated = false
  private readonly stop = new AbortController()
  private closing = false

  async open({ onData, onClose }: TransportHandlers): Promise<void> {
    const { body } = await check(await fetch('/mac-link/stream', { signal: this.stop.signal }))
    void this.pump(body!.getReader(), onData, onClose)
  }

  private async pump(reader: ReadableStreamDefaultReader<Uint8Array>, onData: TransportHandlers['onData'], onClose: TransportHandlers['onClose']) {
    let failure: Error | undefined
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        onData(value)
      }
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error))
    }
    if (!this.closing) onClose(failure)
  }

  async write(bytes: Uint8Array): Promise<void> {
    await check(await fetch('/mac-link/write', { method: 'POST', body: bytes as Uint8Array<ArrayBuffer> }))
  }

  async close(): Promise<void> {
    this.closing = true
    // If the app has stopped, the helper lets go of the printer by itself.
    await fetch('/mac-link/close', { method: 'POST' }).catch(() => undefined)
    this.stop.abort()
  }
}
