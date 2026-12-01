// Response helpers shared by the API functions. Every API response is JSON and never cached.
// No CORS headers are set anywhere: the API is same-origin only.

export function jsonText(status: number, body: string, headers: HeadersInit = {}): Response {
  const h = new Headers(headers)
  h.set('Content-Type', 'application/json; charset=utf-8')
  h.set('Cache-Control', 'no-store')
  h.set('X-Content-Type-Options', 'nosniff')
  return new Response(body, { status, headers: h })
}

export function json(status: number, body: unknown, headers: HeadersInit = {}): Response {
  return jsonText(status, JSON.stringify(body), headers)
}

export function jsonError(status: number, error: string, headers: HeadersInit = {}): Response {
  return json(status, { error }, headers)
}
