// oxlint-disable unicorn/prefer-add-event-listener -- each request gets one handler, as in media-store-idb.ts
/* The exercise catalogue the app downloaded from its server (#252, lib/catalogue-update.ts), kept on
 * the device: IndexedDB database 'forklift-catalogue', store 'kv', two records: 'catalogue' (the
 * list, the aliases and the muscle model) and 'texts' (steps and descriptions), each as the JSON
 * text the server answered, so reading one back costs what the built-in copy's JSON.parse costs.
 *
 * localStorage 'forklift.catalogue' holds the serial of the stored copy, so a start with nothing
 * downloaded (or an app that has since shipped a newer copy) never opens the database at all.
 */
import {
  BUILT_IN_VERSION,
  activeVersion,
  isCatalogue,
  isCatalogueTexts,
  runsBuiltIn,
  setActiveCatalogue
} from '@forklift/exercise-catalogue'
import type { CatalogueTexts } from '@forklift/exercise-catalogue'

const DB = 'forklift-catalogue'
const STORE = 'kv'
/** localStorage key: the serial of the catalogue in the database. */
export const SERIAL_KEY = 'forklift.catalogue'

type Key = 'catalogue' | 'texts'

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('indexedDB request failed'))
  })

function open(idb: IDBFactory | undefined = globalThis.indexedDB): Promise<IDBDatabase> {
  if (!idb) return Promise.reject(new Error('no indexedDB'))
  return new Promise<IDBDatabase>((resolve, reject) => {
    const r = idb.open(DB, 1)
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE)
    }
    r.onsuccess = () => {
      // Another tab upgrading a later version asks this one to let go.
      r.result.onversionchange = () => r.result.close()
      resolve(r.result)
    }
    r.onerror = () => reject(r.error ?? new Error('indexedDB request failed'))
    r.onblocked = () => reject(new Error('blocked'))
  })
}

async function read(key: Key): Promise<string | undefined> {
  const db = await open()
  try {
    return (await req(db.transaction(STORE, 'readonly').objectStore(STORE).get(key))) as string | undefined
  } finally {
    db.close()
  }
}

/** The serial of the catalogue stored on this device, 0 for none. */
export function storedSerial(): number {
  try {
    const n = Number(localStorage.getItem(SERIAL_KEY))
    return Number.isInteger(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}

/** Keeps a downloaded catalogue and its texts (both JSON, as the server answered) for the next start. */
export async function storeCatalogue(serial: number, catalogueJson: string, textsJson: string): Promise<void> {
  const db = await open()
  try {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(catalogueJson, 'catalogue')
    tx.objectStore(STORE).put(textsJson, 'texts')
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'))
      tx.onabort = () => reject(tx.error ?? new Error('aborted'))
    })
  } finally {
    db.close()
  }
  // Only once both are written: a start never finds the serial without the data.
  localStorage.setItem(SERIAL_KEY, String(serial))
}

/** Forgets the stored catalogue: the next start runs the built-in one. */
export async function forgetCatalogue(): Promise<void> {
  try {
    localStorage.removeItem(SERIAL_KEY)
  } catch {
    /* no localStorage: nothing was kept either */
  }
  try {
    const db = await open()
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).clear()
    } finally {
      db.close()
    }
  } catch {
    /* nothing to clear */
  }
}

/** At start, before the app loads (main.ts): runs the app on the stored catalogue when there is one
 * newer than the built-in copy. Anything wrong with it (gone, unreadable, not a catalogue) and the
 * app starts on the built-in copy, and the stored one is forgotten so the next sync fetches it again.
 * An app update that brought a copy at least as new forgets it too. */
export async function startWithStoredCatalogue(): Promise<void> {
  const serial = storedSerial()
  if (!serial) return
  if (serial <= BUILT_IN_VERSION.serial) return void forgetCatalogue()
  try {
    const json = await read('catalogue')
    const catalogue: unknown = json ? JSON.parse(json) : null
    if (isCatalogue(catalogue) && catalogue.serial === serial && setActiveCatalogue(catalogue)) return
  } catch {
    /* fall through to the built-in copy */
  }
  void forgetCatalogue()
}

/** The stored texts, when the app runs the stored catalogue and they belong to it; null otherwise. */
export async function storedTexts(): Promise<CatalogueTexts | null> {
  if (runsBuiltIn()) return null
  try {
    const json = await read('texts')
    const texts: unknown = json ? JSON.parse(json) : null
    return isCatalogueTexts(texts) && texts.serial === activeVersion().serial ? texts : null
  } catch {
    return null
  }
}
