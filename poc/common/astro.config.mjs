import { defineConfig } from 'astro/config'
import preact from '@astrojs/preact'

export default defineConfig({
  output: 'static',
  site: 'https://poc.example.invalid',
  integrations: [preact()],
  build: { inlineStylesheets: 'never' },
  vite: {
    build: { assetsInlineLimit: 0 },
    define: { __POC_APP_VERSION__: JSON.stringify(process.env.POC_VERSION ?? 'v2') },
  },
})
