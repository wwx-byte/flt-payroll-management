import { execFileSync } from 'node:child_process'
import { globSync, mkdirSync, writeFileSync } from 'node:fs'

mkdirSync('release', { recursive: true })
const assets = {
  'scripts/start.mjs': 'scripts/start.mjs',
  'scripts/receipt-server.mjs': 'scripts/receipt-server.mjs',
}
for (const file of globSync('.output/{public,server}/**/*', {
  withFileTypes: true,
})) {
  if (file.isFile()) {
    const path = file.parentPath + '/' + file.name
    assets[path] = path
  }
}
const output = 'release/payroll'
writeFileSync(
  'release/sea.json',
  JSON.stringify({
    main: 'scripts/sea-entry.mjs',
    mainFormat: 'module',
    useVfs: true,
    assets,
    output,
  }),
)
execFileSync(process.execPath, ['--build-sea', 'release/sea.json'], {
  stdio: 'inherit',
})
if (process.platform === 'darwin')
  execFileSync('codesign', ['--force', '--sign', '-', output])
