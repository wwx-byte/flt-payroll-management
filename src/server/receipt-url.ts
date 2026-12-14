export function publicReceiptOrigin() {
  const origin = process.env.PAYROLL_PUBLIC_ORIGIN
  if (!origin || !URL.canParse(origin)) return undefined
  const url = new URL(origin)
  return ['http:', 'https:'].includes(url.protocol) && url.origin === origin
    ? origin
    : undefined
}

export function receiptAddress(id: string, stored?: unknown) {
  const path = '/receipt/' + encodeURIComponent(id)
  const origin = publicReceiptOrigin()
  if (origin) return origin + path
  if (typeof stored === 'string' && URL.canParse(stored)) {
    const url = new URL(stored)
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return stored
  }
  return path
}
