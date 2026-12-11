import { defineConfig } from 'astro/config'
import preact from '@astrojs/preact'

// Dependency versions and the approved deployment origin are determined in STEP2B.
export default defineConfig({
  output: 'static',
  trailingSlash: 'always',
  site: process.env.SAKUPANE_SITE,
  integrations: [preact()],
  build: { inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0 } },
})
