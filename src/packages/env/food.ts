/* The food backend's settings. Here and not in src/packages/food, because the API checks them when it
 * starts (before it loads the food bundle) and the food jobs read them by themselves. */
import { httpUrl, onOff, parsed, text, whole, type ConfigOf } from './index.ts'

export const foodShape = {
  /** Who runs this server, shown beside the food sources in the app. */
  PRIVACY_OPERATOR: text().optional(),
  PRIVACY_CONTACT: text().optional(),
  PRIVACY_BACKUP_RETENTION: text().optional(),

  OFF_ENABLED: onOff().default(true),
  OFF_BASE_URL: httpUrl().default('https://world.openfoodfacts.org'),
  OFF_USER_AGENT: text().default('ForkLift/0.1 (self-hosted; https://github.com/effcamp/openForkLift)'),
  /** Keep this country's products on the server ("canada"), refreshed monthly. Unset: only live lookups. */
  OFF_COUNTRY: parsed<string>(s =>
    /^[a-z]+([ -][a-z]+)*$/i.test(s)
      ? { value: s.toLowerCase().replaceAll(' ', '-') }
      : { not: 'is not a country in English, like canada or united-kingdom' }
  ).optional(),
  OFF_TIMEOUT_MS: whole({ min: 500 }).default(6000),

  USDA_ENABLED: onOff().default(false),
  USDA_API_KEY: text().optional(),
  USDA_BASE_URL: httpUrl().default('https://api.nal.usda.gov/fdc/v1'),

  DSLD_ENABLED: onOff().default(true),
  DSLD_BASE_URL: httpUrl().default('https://api.ods.od.nih.gov/dsld/v9'),

  /** A commercial barcode source (src/packages/food/modules/sources/registry.ts). None ships. */
  COMMERCIAL_BARCODE_PROVIDER: text().optional(),
  COMMERCIAL_BARCODE_API_KEY: text().optional(),

  /** Connections one part of the code may open. The API's records use 5 and food 10 when it is unset. */
  DATABASE_POOL_MAX: whole({ min: 1 }).optional()
} as const

export type FoodConfig = ConfigOf<typeof foodShape>

/** Takes any config that has the food settings among its own. */
export const foodRules = (c: FoodConfig, add: (name: keyof typeof foodShape, why: string) => void): void => {
  if (c.USDA_ENABLED && !c.USDA_API_KEY)
    add('USDA_API_KEY', 'is missing, and USDA_ENABLED is on: set a key, or turn it off')
  if (c.COMMERCIAL_BARCODE_PROVIDER && !c.COMMERCIAL_BARCODE_API_KEY)
    add('COMMERCIAL_BARCODE_API_KEY', 'is missing, and COMMERCIAL_BARCODE_PROVIDER is set')
}
