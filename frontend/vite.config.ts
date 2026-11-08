import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/',
  build: {
    outDir: 'dist',
  },
  server: {
    proxy: {
      // Локальная разработка: API живёт на uvicorn, фронтенд — на Vite.
      '/api': 'http://127.0.0.1:8100',
    },
  },
})
