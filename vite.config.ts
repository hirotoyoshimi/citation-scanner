import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Relative, so the same build works under a sub-path
  // (https://<user>.github.io/citation-scanner/) and at a domain root.
  base: './',
  plugins: [react()],
})
