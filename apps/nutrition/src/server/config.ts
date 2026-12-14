// Server configuration from environment variables. Every variable is documented in .env.example.
import { z } from 'zod'

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())))

const schema = z.object({
  APP_URL: z.string().default('http://localhost:3000'),
  SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  TRUST_PROXY: bool(false),

  /** Shown on /privacy: who runs this server and how to reach them. */
  PRIVACY_OPERATOR: z.string().optional(),
  PRIVACY_CONTACT: z.string().optional(),
  /** e.g. "30 days"; how long the operator keeps backups after an account is deleted */
  PRIVACY_BACKUP_RETENTION: z.string().optional(),

  /** openGym server to suggest when linking body weight; otherwise guessed from APP_URL (gym.<domain>). */
  OPENGYM_URL: z.string().optional(),

  OFF_ENABLED: bool(true),
  OFF_BASE_URL: z.string().default('https://world.openfoodfacts.org'),
  OFF_USER_AGENT: z.string().default('ForkLift/0.1 (self-hosted; https://github.com/effcamp/openForkLift)'),
  OFF_TIMEOUT_MS: z.coerce.number().int().min(500).default(6000),

  USDA_ENABLED: bool(false),
  USDA_API_KEY: z.string().optional(),
  USDA_BASE_URL: z.string().default('https://api.nal.usda.gov/fdc/v1'),

  DSLD_ENABLED: bool(true),
  DSLD_BASE_URL: z.string().default('https://api.ods.od.nih.gov/dsld/v9'),

  /** Optional commercial barcode provider slot (see src/modules/sources/commercial.ts). */
  COMMERCIAL_BARCODE_PROVIDER: z.string().optional(),
  COMMERCIAL_BARCODE_API_KEY: z.string().optional(),

})

export type Config = z.infer<typeof schema>

let cached: Config | null = null
export function config(): Config {
  if (!cached) cached = schema.parse(process.env)
  return cached
}
/** Tests change env between cases. */
export function resetConfig() {
  cached = null
}
