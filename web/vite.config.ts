import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // GitHub Pages serves the site under /spectra/; locally and from the API it lives at /.
  base: process.env.PAGES_BASE ?? '/',
  plugins: [react(), tailwindcss()],
  // Hairline ships its own React entry; one copy of React keeps hooks working.
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { proxy: { '/api': 'http://localhost:8000' } },
})
