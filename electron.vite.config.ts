import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    // Two preloads: the app's window, and the personal audits window's much smaller one (#451)
    build: { rollupOptions: { input: { index: 'src/preload/index.ts', audits: 'src/preload/audits.ts' } } }
  },
  renderer: {
    plugins: [
      react(),
      // Dev server only: React's reload helper is an inline script, which the page's security policy (#293) would block. A built copy keeps the strict policy.
      { name: 'dev-csp', apply: 'serve', transformIndexHtml: (html: string) => html.replace("script-src 'self';", "script-src 'self' 'unsafe-inline';") }
    ]
  }
})
