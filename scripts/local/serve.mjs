// A static server for .local-out that answers like the Android app does (OnWebViewClient): a path
// without an extension is that page's .html file, and any recipe id is the one exported page.
//   node scripts/local/serve.mjs [port]
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.local-out')
const PORT = Number(process.argv[2] ?? 3330)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.gz': 'application/gzip', '.data': 'application/octet-stream', '.woff2': 'font/woff2' }

const isFile = async (p) => {
  try {
    return (await stat(p)).isFile()
  } catch {
    return false
  }
}

/** The same rules as mobile/android OnWebViewClient.localPath. */
export async function resolve(pathname) {
  let p = decodeURIComponent(pathname)
  if (p === '/') return '/app-index.html'
  if (await isFile(path.join(OUT, p))) return p
  if (!path.extname(p) && (await isFile(path.join(OUT, p + '.html')))) return p + '.html'
  const m = /^\/recipes\/([^/.]+)(.*)$/.exec(p)
  if (m && m[1] !== '_') {
    const alt = `/recipes/_${m[2]}`
    if (await isFile(path.join(OUT, alt))) return alt
    if (!path.extname(alt) && (await isFile(path.join(OUT, alt + '.html')))) return alt + '.html'
  }
  return null
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const file = await resolve(url.pathname)
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
    return
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
  res.end(await readFile(path.join(OUT, file)))
}).listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}`))
