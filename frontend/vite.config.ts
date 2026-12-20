import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const api = { '/api': process.env.KNOWTERRA_DEV_API || 'http://127.0.0.1:8765' }

export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { proxy: api, port: 5173, strictPort: true },
  preview: { proxy: api, port: 4173, strictPort: true },
})
