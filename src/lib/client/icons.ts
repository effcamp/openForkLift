// Which icon stands for what, the same everywhere: a nutrient, a meal, a food category.
export const NUTRIENT_ICON: Record<string, string> = {
  energy: 'flame',
  protein: 'drumstick',
  carbohydrate: 'wheat',
  fat: 'drop',
  fibre: 'leaf',
  sugars: 'cube',
  sodium: 'salt',
  water: 'glass',
  alcohol: 'wine',
  caffeine: 'cup',
  supplements: 'pill',
}
export const nutrientIcon = (code: string) => NUTRIENT_ICON[code] ?? 'circle'

/** The usual meals by id; a meal of your own by a word in its name, else a plate. */
export function mealIcon(id: string, name = ''): string {
  const known: Record<string, string> = { breakfast: 'sunrise', lunch: 'sun', dinner: 'moon', snacks: 'cookie', drinks: 'glass' }
  if (known[id]) return known[id]
  const n = name.toLowerCase()
  if (/train|workout|gym|sport/.test(n)) return 'dumbbell'
  if (/früh|frueh|morgen|breakfast|zmorge/.test(n)) return 'sunrise'
  if (/mittag|lunch|zmittag/.test(n)) return 'sun'
  if (/abend|dinner|znacht/.test(n)) return 'moon'
  if (/snack|zvieri|znüni|znueni/.test(n)) return 'cookie'
  return 'utensils'
}

/** Tints for meal icons, so the four usual meals are told apart at a glance. */
export const MEAL_TINT: Record<string, string> = { sunrise: 'var(--orange)', sun: 'var(--yellow)', moon: 'var(--indigo)', cookie: 'var(--teal)', dumbbell: 'var(--red)', glass: 'var(--blue)', utensils: 'var(--grey)' }
