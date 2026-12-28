/**
 * Sleep that keeps running in a background tab. Browsers slow page timers to one
 * tick per second (later, per minute) when a tab is hidden, which would stall an
 * upload. Worker timers are not slowed.
 */
let worker: Worker | null | undefined
let nextId = 0
const waiting = new Map<number, () => void>()

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  if (typeof Worker === 'undefined' || typeof document === 'undefined') return (worker = null)
  const source = 'onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'
  worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })))
  worker.onmessage = (event: MessageEvent<number>) => {
    waiting.get(event.data)?.()
    waiting.delete(event.data)
  }
  return worker
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = getWorker()
    if (!timer) {
      setTimeout(resolve, ms)
      return
    }
    const id = nextId++
    waiting.set(id, resolve)
    timer.postMessage([id, ms])
  })
}
