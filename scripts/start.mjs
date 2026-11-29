// Nitro reads these variables when its Node listener starts.
process.umask(0o077)
delete process.env.HOST
delete process.env.NITRO_HOST
process.env.PORT ??= '8765'
await import('../.output/server/index.mjs')
