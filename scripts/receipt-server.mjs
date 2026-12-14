import { createServer, request } from 'node:http'

export function receiptServer(upstreamPort) {
  const publicOrigin = process.env.PAYROLL_PUBLIC_ORIGIN
  const publicUrl = publicOrigin ? new URL(publicOrigin) : undefined
  if (
    publicUrl &&
    (!['http:', 'https:'].includes(publicUrl.protocol) ||
      publicUrl.origin !== publicOrigin)
  )
    throw new Error('PAYROLL_PUBLIC_ORIGIN 必须为不含路径的 HTTP 或 HTTPS 源。')
  return createServer((incoming, outgoing) => {
    const path = (incoming.url || '').split('?')[0]
    const receipt =
      /^\/receipt\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/?$/.test(path)
    const asset =
      /^\/assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?|png|svg|webp|ico)$/.test(
        path,
      ) ||
      path === '/favicon.ico' ||
      path === '/favicon.svg'
    if (
      !(receipt && ['GET', 'POST'].includes(incoming.method)) &&
      !(asset && ['GET', 'HEAD'].includes(incoming.method))
    ) {
      outgoing.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      outgoing.end('页面不存在。')
      incoming.resume()
      return
    }
    const upstream = request(
      {
        hostname: '127.0.0.1',
        port: upstreamPort,
        path: incoming.url,
        method: incoming.method,
        headers: {
          ...incoming.headers,
          // TLS may terminate at the tunnel without forwarding Host or protocol.
          ...(publicUrl
            ? {
                host: publicUrl.host,
                'x-forwarded-proto': publicUrl.protocol.slice(0, -1),
              }
            : {}),
        },
      },
      (response) => {
        outgoing.writeHead(response.statusCode, response.headers)
        response.pipe(outgoing)
      },
    )
    upstream.on('error', () => {
      if (outgoing.headersSent) return outgoing.destroy()
      outgoing.writeHead(502, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      outgoing.end('工资条服务暂不可用，请稍后重试。')
    })
    incoming.on('aborted', () => upstream.destroy())
    outgoing.on('close', () => upstream.destroy())
    incoming.pipe(upstream)
  })
}
