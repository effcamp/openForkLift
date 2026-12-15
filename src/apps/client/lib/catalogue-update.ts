// Keeps the exercise catalogue current without an app release (#252). The server updates with
// every release; the phone keeps the app it has. Once per start, after the first sync that worked,
// the app asks the server for its catalogue's version, and when the serial is higher than the one
// it runs (and than one it already downloaded), downloads the catalogue and its texts and keeps
// them on the device (lib/catalogue-store.ts). The next start runs on them: the catalogue is indexed
// once when the app loads, and ids never change, so nothing on screen has to move meanwhile.
//
// Quiet: a failure (offline, an older server without the call) leaves the app as it was, and the
// next start asks again.
import type { StoreApi } from 'zustand'
import { activeVersion, isCatalogue, isCatalogueTexts } from '@forklift/exercise-catalogue'
import { storeCatalogue, storedSerial } from './catalogue-store.ts'
import { trpcClient } from './trpc.ts'
import type { StoreState } from '../store/useStore.ts'

/** A few MB on a slow phone link: well past api()'s usual limit. */
const DOWNLOAD_TIMEOUT_MS = 120000

/** What a check did, for the tests and the log. */
export type CheckResult = 'current' | 'downloaded' | 'invalid'

/** Asks the server once and downloads its catalogue when it is newer than any this device has. */
export async function checkCatalogue(client = trpcClient): Promise<CheckResult> {
  const server = await client.exercises.version.query()
  const have = Math.max(activeVersion().serial, storedSerial())
  if (!(server.serial > have)) return 'current'
  const ctx = { context: { alone: true, timeout: DOWNLOAD_TIMEOUT_MS } }
  const [catalogue, texts] = await Promise.all([
    client.exercises.catalogue.query(undefined, ctx),
    client.exercises.texts.query(undefined, ctx)
  ])
  if (!isCatalogue(catalogue) || !isCatalogueTexts(texts) || catalogue.serial !== texts.serial) return 'invalid'
  await storeCatalogue(catalogue.serial, JSON.stringify(catalogue), JSON.stringify(texts))
  return 'downloaded'
}

/** Checks after the first sync of this start that reaches the server, and once only. */
export function startCatalogueUpdates(store: Pick<StoreApi<StoreState>, 'getState' | 'subscribe'>): () => void {
  let started = false
  // lastSynced is kept from the start before. At that moment a phone has not read its pairing yet, and
  // a check then failed before it was sent: only a sync from here on says the server is there.
  const from = Date.now()
  const run = (s: StoreState): void => {
    if (started || !s.user || s.sync.lastSynced < from) return
    started = true
    const t0 = performance.now()
    void checkCatalogue()
      .then(r => {
        if (r !== 'current') console.info(`exercise catalogue: ${r} in ${Math.round(performance.now() - t0)} ms`)
        return r
      })
      .catch(() => {
        /* offline, or a server from before #252: the next start asks again */
      })
  }
  run(store.getState())
  return store.subscribe(s => run(s))
}
