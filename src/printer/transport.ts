/** A two-way byte stream to a printer, real or simulated. */
export interface Transport {
  readonly label: string
  readonly simulated: boolean
  open(handlers: TransportHandlers): Promise<void>
  write(bytes: Uint8Array): Promise<void>
  close(): Promise<void>
}

export interface TransportHandlers {
  onData(bytes: Uint8Array): void
  onClose(reason?: Error): void
}
