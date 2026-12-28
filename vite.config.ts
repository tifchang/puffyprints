import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { macLink } from './mac-link/server'

export default defineConfig({
  plugins: [react(), macLink()],
  optimizeDeps: { exclude: ['@jsquash/jpeg'] },
  worker: { format: 'es' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
})
