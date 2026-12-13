import type { FoodSnapshot } from '@/db/schema'
import type { NutritionBasis } from '@/lib/nutrients/calc'
import type { Food } from '../foods/service'

/** Freeze a catalogue record as it is right now. Diary entries keep this forever. */
export function snapshotFromFood(f: Food): FoodSnapshot {
  return {
    foodId: f.id,
    recipeId: null,
    source: f.source,
    sourceId: f.sourceId,
    name: f.name,
    brand: f.brand,
    basisUnit: f.basisUnit,
    nutrients: f.nutrients,
    flags: f.nutrientFlags,
    density: f.density,
    servings: f.servings,
    defaultServingId: f.defaultServingId,
    packageQuantity: f.packageQuantity && f.packageUnit ? { quantity: f.packageQuantity, unit: f.packageUnit } : null,
    license: f.license,
    attribution: f.attribution,
    capturedFrom: f.updatedAt.toISOString(),
  }
}

export function basisFromSnapshot(s: FoodSnapshot): NutritionBasis {
  return {
    basisUnit: s.basisUnit,
    nutrients: s.nutrients,
    flags: s.flags,
    density: s.density,
    servings: s.servings,
    defaultServingId: s.defaultServingId,
    packageQuantity: s.packageQuantity,
  }
}
