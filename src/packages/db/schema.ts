/* The one Postgres (docs/ARCHITECTURE.md). Three schemas live here:

     core  what belongs to no one domain: the owner and the sessions (the one login), the rest of
           the server's own state, the day note, and the change sequence every synced record
           takes its `seq` from.
     gym   the training profile, one table per kind of record (src/records.ts).
     health  what the phone read from Health Connect, as it came (docs/HEALTH_DATA.md). Not part of
           the profile: it is not synced back to a device, and its tables have none of the
           bookkeeping below.

   Nutrition keeps its own tables and migrations for now (src/packages/food/migrations) and moves into
   a `nutrition` schema of the same database later in Wave 3.

   One owner per server, so no table of core or gym's records has a user column. Every synced table has the same
   bookkeeping columns: `version` counts the record's own writes (a device sends the version it
   last saw), `seq` is where the write sits in the one change sequence (a device asks for every
   record past the `seq` it has), and `deleted_at` marks a tombstone, which stays so the deletion
   reaches every device. `data` is the record as the app knows it; a few columns are lifted out of
   it for queries and are rewritten from `data` on every write. */
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

export const core = pgSchema('core')
export const gym = pgSchema('gym')
export const health = pgSchema('health')

/** The change sequence: every write to a synced record takes the next value as its `seq`. */
export const changeSeq = core.sequence('change_seq')

const synced = () => ({
  id: text('id').primaryKey(),
  version: integer('version').notNull().default(1),
  seq: bigint('seq', { mode: 'number' }).notNull().default(sql`nextval('core.change_seq')`),
  // Position in an ordered list (routines, cards): the app's own order survives the round trip.
  ord: doublePrecision('ord'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  // When the device made the edit (ms), which decides a conflict: the later edit wins. Null for
  // a record that came in through the one-time import.
  editedAt: bigint('edited_at', { mode: 'number' }),
  // The same for its place in the list (`ord`), which is moved and weighed apart from what is in it (sync.ts).
  // Null: never moved since this was kept.
  movedAt: bigint('moved_at', { mode: 'number' }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  // The unit the weights in `data` are in, kg or lb: after a switch, a record may still be in the one before it.
  unit: text('unit'),
  // JSON null is stored as SQL null: a setting such as targetW is often null.
  data: jsonb('data')
})
const bySeq = (name: string) => (t: { seq: AnyPgColumn }) => [index(name).on(t.seq)]

/* ---------------------------------------------------------------- core ---- */

/** The answer to every sync change already applied, by its `opId`: a retried batch gets the same
    answers and changes nothing. Old entries are dropped after 30 days. */
export const syncOps = core.table('sync_ops', {
  opId: text('op_id').primaryKey(),
  result: jsonb('result').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

/** Each start of the server, and how far its records went by then: the highest `seq` among them. A start a device
    has heard of and that is not here, or a later one that began before what the device has read, tells that
    the database was put back to an earlier copy (sync.ts serverStart). `id` is the time and a random part, so a
    start after a restore never has the id of one that was lost.

    A migration that writes records anew (a new `seq`) has to note a start of its own first, with the highest `seq` from
    before it: otherwise the server's start after it seems to have all a device read of a later copy. */
export const serverStarts = core.table('server_starts', {
  id: text('id').primaryKey(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  cursor: bigint('cursor', { mode: 'number' }).notNull()
})

/** What a start did once to the records that SQL alone cannot do, by name (weigh-in-ids.ts). It comes and goes with the records
    in a backup, so a server put back to one from before does it again. */
export const recordMoves = core.table('record_moves', {
  id: text('id').primaryKey(),
  doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
  // The records as they were before it. Nothing reads them: they are there should it have got one wrong.
  was: jsonb('was')
})

/** The profiles of the server: the owner (`data.owner`), and on a server from before the one
    owner rule, the older profiles. `data` is the profile as the gym API keeps it (name, password
    hash, settings); `ord` keeps their order, which decides the owner of such an old server. */
export const users = core.table('users', {
  id: text('id').primaryKey(),
  ord: integer('ord').notNull(),
  name: text('name'),
  data: jsonb('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/** Every browser and device signed in before Better Auth (issue 240, step 5 drops it): only the token's hash. */
export const sessions = core.table(
  'sessions',
  {
    id: text('id').primaryKey(),
    ord: integer('ord').notNull(),
    userId: text('user_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    data: jsonb('data').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [index('sessions_user').on(t.userId)]
)

/** How often each screen and button of the app was used, by day (docs/USAGE_STATS.md). `name` is the
    button's, '' for the screen itself having been opened; `client` is 'app' or 'web'. */
export const usageDaily = core.table(
  'usage_daily',
  {
    day: date('day').notNull(),
    client: text('client').notNull(),
    screen: text('screen').notNull(),
    name: text('name').notNull(),
    count: integer('count').notNull()
  },
  t => [primaryKey({ columns: [t.day, t.client, t.screen, t.name] })]
)

/* Sign-in, kept by Better Auth (src/services/api/auth.ts, issue #240). The property names are the
   field names Better Auth asks for; the columns are snake_case like the rest. `auth_session.token`
   holds the SHA-256 of the session token, never the token itself (auth.ts hashes it on the way
   in), so a copy of the database cannot be replayed as a session. */
const stamps = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/** The owner, as Better Auth knows it: the same id as core.users; the e-mail is a placeholder. */
export const authUser = core.table('auth_user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  ...stamps()
})

/** Every browser and phone signed in. `kind` is 'browser' or 'device'; `label` is what Settings
    shows for it. */
export const authSession = core.table(
  'auth_session',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    kind: text('kind').notNull().default('browser'),
    label: text('label').notNull().default(''),
    ...stamps()
  },
  t => [index('auth_session_user').on(t.userId)]
)

/** How the owner signs in: one `credential` row with the password hash (argon2id, password.ts). */
export const authAccount = core.table(
  'auth_account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    ...stamps()
  },
  t => [index('auth_account_user').on(t.userId)]
)

/** Better Auth's one-time values (none of the flows ForkLift uses writes here yet). */
export const authVerification = core.table(
  'auth_verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...stamps()
  },
  t => [index('auth_verification_identifier').on(t.identifier)]
)

/* Scoped API tokens and the assistants' connector sign-in (issue #240 steps 3-4,
   src/services/api/grants.ts): Better Auth's api-key and oauth-provider plugins. Every token and
   refresh token is stored as a hash, never as itself. A row that names the owner goes with them
   (`onDelete: 'cascade'`). */
const ownerRef = () =>
  text('user_id')
    .notNull()
    .references(() => authUser.id, { onDelete: 'cascade' })

/** A scoped token (`ogt_…`, Settings → API tokens). `permissions` holds what it may reach, per
    category; `metadata` nothing yet. */
export const authApiKey = core.table(
  'auth_apikey',
  {
    id: text('id').primaryKey(),
    configId: text('config_id').notNull().default('default'),
    name: text('name'),
    start: text('start'),
    referenceId: text('reference_id')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
    prefix: text('prefix'),
    key: text('key').notNull(),
    refillInterval: integer('refill_interval'),
    refillAmount: integer('refill_amount'),
    lastRefillAt: timestamp('last_refill_at', { withTimezone: true }),
    enabled: boolean('enabled').default(true),
    rateLimitEnabled: boolean('rate_limit_enabled').default(true),
    rateLimitTimeWindow: integer('rate_limit_time_window'),
    rateLimitMax: integer('rate_limit_max'),
    requestCount: integer('request_count').default(0),
    remaining: integer('remaining'),
    lastRequest: timestamp('last_request', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    permissions: text('permissions'),
    metadata: text('metadata'),
    ...stamps()
  },
  t => [index('auth_apikey_key').on(t.key), index('auth_apikey_reference').on(t.referenceId)]
)

/** An assistant that signs in: from its client metadata document (CIMD, the usual way), or
    registered (RFC 7591, off unless OAUTH_REGISTRATION=on). */
export const authOauthClient = core.table('auth_oauth_client', {
  id: text('id').primaryKey(),
  clientId: text('client_id').notNull().unique(),
  clientSecret: text('client_secret'),
  clientDiscoveryId: text('client_discovery_id'),
  disabled: boolean('disabled').default(false),
  skipConsent: boolean('skip_consent'),
  enableEndSession: boolean('enable_end_session'),
  subjectType: text('subject_type'),
  scopes: text('scopes').array(),
  clientCredentialsScopes: text('client_credentials_scopes').array(),
  userId: text('user_id').references(() => authUser.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
  name: text('name'),
  uri: text('uri'),
  icon: text('icon'),
  contacts: text('contacts').array(),
  tos: text('tos'),
  policy: text('policy'),
  softwareId: text('software_id'),
  softwareVersion: text('software_version'),
  softwareStatement: text('software_statement'),
  redirectUris: text('redirect_uris').array().notNull(),
  postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
  backchannelLogoutUri: text('backchannel_logout_uri'),
  backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
  applicationType: text('application_type'),
  jwks: text('jwks'),
  jwksUri: text('jwks_uri'),
  grantTypes: text('grant_types').array(),
  responseTypes: text('response_types').array(),
  requirePKCE: boolean('require_pkce'),
  dpopBoundAccessTokens: boolean('dpop_bound_access_tokens').default(false),
  referenceId: text('reference_id'),
  metadata: jsonb('metadata')
})

/** The MCP endpoint, the one resource the tokens are for (RFC 8707). */
export const authOauthResource = core.table('auth_oauth_resource', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required').default(false),
  disabled: boolean('disabled').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
  policyVersion: integer('policy_version').default(1),
  metadata: jsonb('metadata')
})

export const authOauthClientResource = core.table(
  'auth_oauth_client_resource',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => authOauthClient.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => authOauthResource.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
  },
  t => [
    index('auth_oauth_client_resource_client').on(t.clientId),
    index('auth_oauth_client_resource_res').on(t.resourceId)
  ]
)

const grantColumns = () => ({
  id: text('id').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => authOauthClient.clientId, { onDelete: 'cascade' }),
  sessionId: text('session_id').references(() => authSession.id, { onDelete: 'set null' }),
  referenceId: text('reference_id'),
  authorizationCodeId: text('authorization_code_id'),
  resources: text('resources').array(),
  requestedUserInfoClaims: text('requested_user_info_claims').array(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }),
  revoked: timestamp('revoked', { withTimezone: true }),
  confirmation: jsonb('confirmation'),
  scopes: text('scopes').array().notNull()
})

/** A connection's refresh token (its hash): each use rotates it. */
export const authOauthRefreshToken = core.table(
  'auth_oauth_refresh_token',
  {
    ...grantColumns(),
    token: text('token').notNull().unique(),
    userId: ownerRef(),
    authTime: timestamp('auth_time', { withTimezone: true }),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: timestamp('rotation_replay_expires_at', { withTimezone: true })
  },
  t => [
    index('auth_oauth_refresh_client').on(t.clientId),
    index('auth_oauth_refresh_user').on(t.userId),
    index('auth_oauth_refresh_session').on(t.sessionId),
    index('auth_oauth_refresh_code').on(t.authorizationCodeId)
  ]
)

/** An access token (its hash) the connector sends to /mcp. */
export const authOauthAccessToken = core.table(
  'auth_oauth_access_token',
  {
    ...grantColumns(),
    token: text('token').unique(),
    userId: text('user_id').references(() => authUser.id, { onDelete: 'cascade' }),
    refreshId: text('refresh_id').references((): AnyPgColumn => authOauthRefreshToken.id, { onDelete: 'cascade' })
  },
  t => [
    index('auth_oauth_access_client').on(t.clientId),
    index('auth_oauth_access_user').on(t.userId),
    index('auth_oauth_access_session').on(t.sessionId),
    index('auth_oauth_access_code').on(t.authorizationCodeId),
    index('auth_oauth_access_refresh').on(t.refreshId)
  ]
)

/** What the owner allowed an assistant: the scopes picked on the consent page. One per assistant. */
export const authOauthConsent = core.table(
  'auth_oauth_consent',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => authOauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => authUser.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
  },
  t => [index('auth_oauth_consent_client').on(t.clientId), index('auth_oauth_consent_user').on(t.userId)]
)

/** Used client assertions (private_key_jwt), so none is taken twice. No ForkLift client uses them. */
export const authOauthClientAssertion = core.table('auth_oauth_client_assertion', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
})

/** The rest of the server's own state, one row per collection (push subscriptions, API tokens,
    OAuth clients, ...), as the gym API keeps it in memory. */
export const serverState = core.table('server_state', {
  name: text('name').primaryKey(),
  data: jsonb('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
})

/** One note per date (docs/design/SYNC.md). `id` is the date. */
export const dayNotes = core.table(
  'day_notes',
  {
    ...synced(),
    date: date('date'),
    tag: text('tag')
  },
  bySeq('day_notes_seq')
)

/* ----------------------------------------------------------------- gym ---- */

export const workouts = gym.table(
  'workouts',
  {
    ...synced(),
    date: date('date'),
    exerciseIds: text('exercise_ids').array()
  },
  t => [index('workouts_seq').on(t.seq), index('workouts_date').on(t.date)]
)

export const routines = gym.table('routines', synced(), bySeq('routines_seq'))
/** The profile's own exercises (customEx). The catalogue's stay in the app. */
export const exercises = gym.table('exercises', synced(), bySeq('exercises_seq'))
export const programmes = gym.table('programmes', synced(), bySeq('programmes_seq'))

export const weighIns = gym.table(
  'weigh_ins',
  {
    ...synced(),
    date: date('date'),
    weight: doublePrecision('weight')
  },
  t => [index('weigh_ins_seq').on(t.seq), index('weigh_ins_date').on(t.date)]
)

export const measurements = gym.table(
  'measurements',
  {
    ...synced(),
    date: date('date')
  },
  t => [index('measurements_seq').on(t.seq), index('measurements_date').on(t.date)]
)

/** The daily check-in before a workout, one per date. `id` is the date. */
export const dayForms = gym.table(
  'day_forms',
  {
    ...synced(),
    date: date('date')
  },
  bySeq('day_forms_seq')
)

export const gymCards = gym.table('gym_cards', synced(), bySeq('gym_cards_seq'))
export const equipmentProfiles = gym.table('equipment_profiles', synced(), bySeq('equipment_profiles_seq'))

/** One entry of a keyed map (exWeights, plates, loadKind, …): `id` is `<map>:<key>`. */
export const mapEntries = gym.table(
  'map_entries',
  {
    ...synced(),
    map: text('map').notNull(),
    key: text('key').notNull()
  },
  t => [index('map_entries_seq').on(t.seq), index('map_entries_map').on(t.map)]
)

/** Every other top-level setting of the profile, one row per key: `id` is the key. */
export const settings = gym.table('settings', synced(), bySeq('settings_seq'))

/* -------------------------------------------------------------- health ---- */

/** One Health Connect record as the phone read it, or one day's step total (`StepsDaily`), which
    Health Connect works out without counting two apps' steps twice. `data` holds what the type
    has, the samples of a heart rate record included; nothing in it is corrected or merged, so what
    counts is decided when it is read. A record deleted on the phone keeps its row, with
    `deleted_at`. `source` is the installation of the app that sent it last. */
export const healthRecords = health.table(
  'records',
  {
    userId: text('user_id').notNull(),
    /** Health Connect's own id of the record. */
    hcId: text('hc_id').notNull(),
    type: text('type').notNull(),
    /** The package that wrote it to Health Connect. */
    origin: text('origin').notNull(),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    /** Null for a record of one moment. */
    endAt: timestamp('end_at', { withTimezone: true }),
    /** Seconds east of UTC where it was recorded; null when the app that wrote it did not say. */
    zoneOffset: integer('zone_offset'),
    data: jsonb('data').notNull(),
    /** When it last changed in Health Connect. */
    modifiedAt: timestamp('modified_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    source: text('source').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    /** For a record of many readings: how many, their sum, the lowest and the highest, worked out by
        Postgres whenever the record is written. A year of heart rate by day is read from these; taking
        its millions of samples apart takes many times as long. */
    readings: doublePrecision('readings').array().generatedAlwaysAs(sql`health.readings_of(data)`)
  },
  t => [primaryKey({ columns: [t.userId, t.hcId] }), index('records_type_start').on(t.userId, t.type, t.startAt)]
)

/** How far an installation of the app has got with each stream (a record type): the phone's own
    note, written together with the records it is about, so the two can't disagree. */
export const healthCursors = health.table(
  'cursors',
  {
    userId: text('user_id').notNull(),
    source: text('source').notNull(),
    stream: text('stream').notNull(),
    cursor: text('cursor').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  t => [primaryKey({ columns: [t.userId, t.source, t.stream] })]
)
