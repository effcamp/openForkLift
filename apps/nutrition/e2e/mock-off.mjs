// A stand-in for the Open Food Facts API: serves the fixture products, 404 for anything else.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const products = {}
for (const code of ['3017620422003', '5449000000996']) products[code] = readFileSync(new URL(`../tests/fixtures/off-${code}.json`, import.meta.url))
const port = Number(process.env.MOCK_OFF_PORT ?? 3299)
createServer((req, res) => {
  const m = /\/api\/v2\/product\/(\d+)\.json/.exec(req.url ?? '')
  if (m && products[m[1]]) {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(products[m[1]])
  }
  if (req.url?.startsWith('/cgi/search.pl')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ products: Object.values(products).map((b) => JSON.parse(b).product) }))
  }
  if (req.url === '/health') return res.end('ok')
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ status: 0, status_verbose: 'product not found' }))
}).listen(port, () => console.log(`mock OFF on ${port}`))
