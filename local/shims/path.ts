// node:path, POSIX style: all the server code needs to name a stored photo.
function normalize(p: string): string {
  const abs = p.startsWith('/')
  const out: string[] = []
  for (const part of p.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.')
}
export const join = (...parts: string[]) => normalize(parts.filter(Boolean).join('/'))
export const resolve = (...parts: string[]) => {
  let p = ''
  for (const part of parts) p = part.startsWith('/') ? part : p + '/' + part
  return normalize(p.startsWith('/') ? p : '/' + p)
}
export const dirname = (p: string) => {
  const n = normalize(p)
  const i = n.lastIndexOf('/')
  return i <= 0 ? (n.startsWith('/') ? '/' : '.') : n.slice(0, i)
}
export const basename = (p: string, ext?: string) => {
  const b = normalize(p).split('/').pop() ?? ''
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b
}
export const extname = (p: string) => {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i <= 0 ? '' : b.slice(i)
}
export const isAbsolute = (p: string) => p.startsWith('/')
export const sep = '/'
const path = { join, resolve, dirname, basename, extname, isAbsolute, sep, normalize }
export default path
