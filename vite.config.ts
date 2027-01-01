import solid from '@solidjs/vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [solid()],
  // Lets `npm run tunnel` reach the dev server.
  server: { allowedHosts: ['.trycloudflare.com'] },
})
