// Which live providers are active, from configuration.

import { config } from '@/server/config'
import { offAdapter } from './off'
import type { FoodSourceAdapter } from './types'
import { usdaAdapter } from './usda'

/** Providers asked for a barcode, in order, after the local catalogue. */
export function barcodeProviders(): FoodSourceAdapter[] {
  return config().OFF_ENABLED ? [offAdapter()] : []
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
