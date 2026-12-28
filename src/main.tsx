import '@fontsource-variable/gabarito'
import '@fontsource-variable/caveat'
import '@fontsource/bangers'
import '@fontsource/pacifico'
import '@fontsource/shrikhand'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { listDocs } from './editor/assets'
import { FONTS } from './editor/model'
import { openDoc, say } from './editor/store'
import './styles.css'

async function start() {
  // Canvas text falls back silently unless its font has already loaded.
  await Promise.allSettled(FONTS.flatMap(({ name }) => [document.fonts.load(`400 20px "${name}"`), document.fonts.load(`700 20px "${name}"`)]))
  try {
    const [latest] = await listDocs()
    if (latest) await openDoc(latest)
  } catch {
    say('Earlier sheets could not be loaded from this browser.')
  }
  createRoot(document.getElementById('root')!).render(<App />)
}
void start()
