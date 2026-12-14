// Nitro reads these variables when its Node listener starts.
process.umask(0o077)
delete process.env.HOST
delete process.env.NITRO_HOST
process.env.PORT ??= '8765'
if (process.env.RECEIPT_PORT) {
  const port = Number(process.env.RECEIPT_PORT)
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    port === Number(process.env.PORT)
  )
    throw new Error('RECEIPT_PORT 必须为 1–65535 且不能与 PORT 相同。')
  const { receiptServer } = await import('./receipt-server.mjs')
  const server = receiptServer(Number(process.env.PORT))
  server.listen(port, process.env.RECEIPT_HOST || '0.0.0.0')
  await new Promise((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  const close = () => {
    server.close()
    setTimeout(() => server.closeAllConnections(), 5000).unref()
  }
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
  console.info('[receipt] 员工专用端口已启动：' + port)
}
await import('../.output/server/index.mjs')
