import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import pkg from './package.json' with { type: 'json' }

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'kern-platform-marker',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'kern-platform.json', source: JSON.stringify({ platform: process.env.VITE_PLATFORM === 'wails' ? 'wails' : 'browser-preview' }) })
    },
  }],
  // Milkdown's ready-made code/list NodeViews use Vue internally.
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(process.env.KERN_VERSION || pkg.version), __VUE_OPTIONS_API__: false, __VUE_PROD_DEVTOOLS__: false, __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false },
  base: './',
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
