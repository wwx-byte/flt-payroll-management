import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import stylex from '@stylexjs/unplugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'

export default defineConfig({
  define: {
    __PAYROLL_SCHEMA__: JSON.stringify(
      readFileSync(
        new URL('./src/server/payroll-schema.sql', import.meta.url),
        'utf8',
      ),
    ),
    __PAYSLIP_SCHEMA__: JSON.stringify(
      readFileSync(
        new URL('./src/server/payslip-schema.sql', import.meta.url),
        'utf8',
      ),
    ),
  },
  plugins: [
    tanstackStart({ router: { generatedRouteTree: 'route-tree.gen.ts' } }),
    stylex.vite({ useCSSLayers: true }),
    react(),
    nitro({ preset: 'node-server', compressPublicAssets: true }),
  ],
  build: { outDir: 'build' },
  server: {
    fs: {
      deny: [
        '**/data/**',
        '**/payroll-data/**',
        '**/*.sqlite3*',
        '**/initial-login.txt',
        '**/.env*',
        '**/.git/**',
        '**/*.{pem,crt}',
      ],
    },
  },
})
