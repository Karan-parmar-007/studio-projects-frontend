import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const root = path.dirname(fileURLToPath(import.meta.url))
const API = process.env.STUDIO_API ?? 'http://127.0.0.1:8001'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(root, './src') },
  },
  server: {
    host: '0.0.0.0',
    port: Number(process.env.PORT ?? 5174),
    strictPort: true,
    proxy: {
      '/api/auth': { target: 'http://127.0.0.1:8002', changeOrigin: true },
      '/api/studio': { target: API, changeOrigin: true },
    },
  },
})
