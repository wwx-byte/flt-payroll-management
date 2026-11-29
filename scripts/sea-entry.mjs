import { dirname, join } from 'node:path'

const directory = dirname(process.execPath)
process.chdir(directory)
try {
  process.loadEnvFile(join(directory, '.env'))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
// Use the store's default data/ and legacy migration check in the deployment directory.
delete process.env.PAYROLL_DATA_DIR
await import('./scripts/start.mjs')
