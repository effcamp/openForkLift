// Which live providers are active, from configuration.
//
// Commercial barcode APIs plug in through registerCommercialProvider(): implement
// FoodSourceAdapter (set persistable=false unless your contract allows storing results),
// register it under a name, and set COMMERCIAL_BARCODE_PROVIDER=<name>. None ships with
// openNutrition. See docs/data-sources.md.

import { config } from '@/server/config'
import { offAdapter } from './off'
import type { FoodSourceAdapter } from './types'
import { usdaAdapter } from './usda'

const commercial = new Map<string, () => FoodSourceAdapter>()

export function registerCommercialProvider(name: string, factory: () => FoodSourceAdapter) {
  commercial.set(name, factory)
}

/** Providers asked for a barcode, in order, after the local catalogue. */
export function barcodeProviders(): FoodSourceAdapter[] {
  const c = config()
  const list: FoodSourceAdapter[] = []
  if (c.OFF_ENABLED) list.push(offAdapter())
  if (c.COMMERCIAL_BARCODE_PROVIDER) {
    const f = commercial.get(c.COMMERCIAL_BARCODE_PROVIDER)
    if (f) list.push(f())
    else console.warn(`COMMERCIAL_BARCODE_PROVIDER=${c.COMMERCIAL_BARCODE_PROVIDER} is not registered; ignoring`)
  }
  return list
}

export function searchProviders(): FoodSourceAdapter[] {
  const c = config()
  const list: FoodSourceAdapter[] = []
  if (c.OFF_ENABLED) list.push(offAdapter())
  if (c.USDA_ENABLED && c.USDA_API_KEY) list.push(usdaAdapter())
  return list
}

export function searchProvider(id: string): FoodSourceAdapter | null {
  return searchProviders().find((p) => p.id === id) ?? null
}
