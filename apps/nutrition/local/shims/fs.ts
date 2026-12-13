// node:fs/promises for the on-phone build: files (meal photos) live in IndexedDB, keyed by path.
import { LocalBuffer } from './buffer'

const DB = 'opennutrition-files'
const STORE = 'files'
let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  })
  return opening
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req ? req.result : undefined)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

function missing(path: string): Error {
  return Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' })
}

export async function mkdir(): Promise<void> {
  // folders are only prefixes here
}

export async function writeFile(path: string, data: Uint8Array | string): Promise<void> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  await run('readwrite', (s) => s.put(bytes, path))
}

export async function readFile(path: string): Promise<LocalBuffer>
export async function readFile(path: string, encoding: string): Promise<string>
export async function readFile(path: string, encoding?: string): Promise<LocalBuffer | string> {
  const v = await run<Uint8Array | undefined>('readonly', (s) => s.get(path))
  if (!v) throw missing(path)
  const buf = LocalBuffer.from(v)
  return encoding ? buf.toString(encoding) : buf
}

/** One file, or with `recursive` everything under a folder. A missing path needs `force`. */
export async function rm(path: string, opts: { force?: boolean; recursive?: boolean } = {}): Promise<void> {
  if (opts.recursive) {
    const prefix = path.endsWith('/') ? path : path + '/'
    await run('readwrite', (s) => {
      s.delete(path)
      s.delete(IDBKeyRange.bound(prefix, prefix + '￿'))
    })
    return
  }
  const had = await run<IDBValidKey | undefined>('readonly', (s) => s.getKey(path))
  if (had === undefined) {
    if (opts.force) return
    throw missing(path)
  }
  await run('readwrite', (s) => s.delete(path))
}

export async function stat(path: string): Promise<{ size: number; isFile: () => boolean; isDirectory: () => boolean }> {
  const v = await run<Uint8Array | undefined>('readonly', (s) => s.get(path))
  if (!v) throw missing(path)
  return { size: v.byteLength, isFile: () => true, isDirectory: () => false }
}

export async function readdir(path: string): Promise<string[]> {
  const prefix = path.endsWith('/') ? path : path + '/'
  const keys = (await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys(IDBKeyRange.bound(prefix, prefix + '￿')))) ?? []
  return [...new Set(keys.map((k) => String(k).slice(prefix.length).split('/')[0]))]
}

const fs = { mkdir, writeFile, readFile, rm, stat, readdir }
export default fs
