// Puts a stand-in api written against the REST token routes behind the tRPC procedures the MCP
// server calls (api/trpc/router.ts `tokenData.*`): each call is handed to the stand-in as its REST
// route, and the answer comes back the way tRPC sends it (api/trpc/init.ts): `{ result: { data } }`,
// or `{ error: { message, data: { httpStatus, appCode, extra } } }`. `trpc: false` is a server from
// before tRPC: /api/trpc is its plain 404, and the stand-in answers REST only. `trpc: 'html'` is a
// proxy that serves a page of its own there.
const ROUTES = {
  'tokenData.me': ['GET', '/api/token/me'],
  'tokenData.get': ['GET', '/api/token/data'],
  'tokenData.rev': ['GET', '/api/token/data/rev'],
  'tokenData.put': ['PUT', '/api/token/data']
}

export function asTrpc(handler, { trpc = true } = {}) {
  return (req, res) => {
    const m = /^\/api\/trpc\/([^?]+)/.exec(req.url)
    if (!m) return handler(req, res)
    if (!trpc) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":"not found"}') }
    if (trpc === 'html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><p>the app') }
    const route = ROUTES[m[1]]
    if (!route) return send(res, 404, { error: { message: 'No procedure found', data: { code: 'NOT_FOUND', httpStatus: 404 } } })
    // A mutation is a POST; the REST route it stands for is a PUT, with the same body.
    if ((route[0] === 'PUT') !== (req.method === 'POST')) return send(res, 405, { error: { message: 'wrong method', data: { httpStatus: 405 } } })
    req.method = route[0]
    req.url = route[1]
    let status = 200
    const writeHead = res.writeHead.bind(res)
    const end = res.end.bind(res)
    res.writeHead = code => { status = code; return res }
    res.end = raw => {
      let body = null
      try { body = JSON.parse(String(raw)) } catch { /* not JSON: passed on as an error without a body */ }
      const ok = status >= 200 && status < 300
      const { error, code, ...extra } = body || {}
      const out = ok
        ? { result: { data: body } }
        : { error: { message: typeof error === 'string' ? error : 'error', code: -32000, data: { httpStatus: status, appCode: code ?? null, extra: Object.keys(extra).length ? extra : null } } }
      writeHead(status, { 'content-type': 'application/json' })
      return end(JSON.stringify(out))
    }
    return handler(req, res)
  }
}

function send(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
