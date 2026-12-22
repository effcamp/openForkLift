/* The input of every procedure (router.ts), as Zod schemas. Each field says what it is in
   .describe(), so the same schemas can later define the MCP server's tools.

   These check the shape; the operations behind them (server.ts `ops`) still check the meaning
   (a push key of the right length, a scope the token may have), with messages and codes of their
   own, and clamp what needs it (a name's length, a rest's hour). Unknown fields are dropped, not
   refused, so an older server takes a newer app's calls. */
import { z } from 'zod'
import { TOKEN_LEVELS } from '@forklift/contract/tokens'

/** A short id the app makes once per install (lib/device-id), so a rest timer's push reaches only
 * the phone or browser that started it. */
const deviceId = z.string().max(64).optional().describe('This device’s id, so a push meant for it reaches only it.')

export const revokeSessionInput = z.object({
  id: z.string().min(1).describe('The id of the session to end, from account.sessions.')
})

const level = z.enum(TOKEN_LEVELS).describe("'off', 'view' (read) or 'apply' (read and change).")
export const createTokenInput = z.object({
  name: z.string().default('').describe('A name to tell the token apart by, such as the program using it.'),
  scopes: z
    .object({
      workouts: level.optional(),
      plans: level.optional(),
      bodyweight: level.optional(),
      measurements: level.optional(),
      notes: level.optional(),
      nutrition: level.optional(),
      reports: level.optional(),
      health: level.optional(),
      cycle: level.optional()
    })
    .describe('What the token may do, by category. A category left out is off.'),
  days: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('How many days the token lasts: 7, 30, 90 or 365, or 0 for until revoked. 90 if left out.')
})
export const revokeTokensInput = z.object({
  id: z.string().min(1).optional().describe('The token to revoke, from tokens.list. Left out, every token is revoked.')
})

export const tokenWriteInput = z.object({
  state: z
    .record(z.string(), z.unknown())
    .describe(
      'The profile as the token may write it: the keys of its categories, as tokenData.get returned them, with the changes made.'
    ),
  baseRev: z
    .number()
    .int()
    .min(0)
    .describe(
      'The `rev` tokenData.get returned: the write is refused with a conflict if the profile has moved on since.'
    )
})

// What the device last heard, for the server to tell whether it was put back to an earlier backup since. A device
// that has heard of no start yet, or an older app, leaves both out.
const heard = {
  start: z.string().max(100).optional().describe('The server’s start the device last heard of, as an answer gave it.'),
  read: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('The highest `seq` the device has seen of the server, in a pull or in the answer to a push.')
}

export const syncPullInput = z.object({
  ...heard,
  since: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe('The cursor the device last got from the server; 0 for everything.'),
  limit: z.number().int().min(1).max(5000).default(1000).describe('The most records one page holds (1 to 5000).')
})

const change = z.object({
  opId: z.string().describe('A unique id of this change, so sending it twice applies it once.'),
  kind: z.string().describe('The kind of record, such as workout, routine or setting (src/packages/db records.ts).'),
  id: z.string().describe('The record’s id within its kind.'),
  baseVersion: z.number().int().min(0).describe('The version of the record the device last saw; 0 for a new record.'),
  at: z.number().describe('When the device made the change, ms since the epoch.'),
  ord: z.number().nullable().optional().describe('Where the record sits in its list, for kinds kept in order.'),
  data: z.unknown().optional().describe('The record itself; left out when deleting.'),
  deleted: z.boolean().optional().describe('True to delete the record.'),
  unit: z
    .string()
    .optional()
    .describe('The unit the weights in the record are in (kg or lb). Not written when the profile is in the other one.')
})
export const syncPushInput = z.object({
  ...heard,
  // A change that does not match is passed on as it came (.catch), not refused with the rest:
  // the server marks that one change `invalid` and applies the others, so
  // one bad record on a phone cannot hold up its whole queue.
  changes: z
    .array(change.catch(ctx => ctx.value as z.infer<typeof change>))
    .max(500)
    .describe('The changes to write, at most 500. A change that lost to a later edit comes back `kept`.')
})

const edit = z.object({
  kind: z.string().describe('The kind of record, such as workout, routine or setting (src/packages/db records.ts).'),
  id: z.string().describe('The record’s id within its kind.'),
  at: z.number().describe('When the record was last edited, on the server’s clock, ms since the epoch.'),
  data: z.unknown().optional().describe('The record as the device has it; left out when it was deleted.'),
  deleted: z.boolean().optional().describe('True when that edit deleted it.'),
  ord: z.number().nullish().describe('Its place in the list, for kinds kept in order.'),
  movedAt: z.number().nullish().describe('When it was given that place, as `at`. Weighed apart from the edit.')
})
export const syncExchangeInput = z.object({
  ...heard,
  unit: z
    .enum(['kg', 'lb'])
    .describe('The unit of the device’s copy. Nothing is written while the profile is in the other.'),
  since: z.number().int().min(0).default(0).describe('The cursor of the last answer; 0 for everything.'),
  limit: z.number().int().min(1).max(5000).default(1000).describe('The most records one page holds (1 to 5000).'),
  // As with a push: one that does not match is passed on, and refused by itself.
  edits: z
    .array(edit.catch(ctx => ctx.value as z.infer<typeof edit>))
    .max(500)
    .describe('The records edited on the device and not confirmed yet, each whole, at most 500.')
})

export const switchUnitInput = z.object({
  ...heard,
  unit: z.enum(['kg', 'lb']).describe('The unit to put the profile in. In that one already, nothing changes.'),
  convert: z
    .boolean()
    .describe('True to convert every weight; false to keep the numbers and change only the unit they are in.'),
  at: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'When the switch was made, for one the server lost when it was put back to a backup: made again unless a later one is there. Left out, it is made now.'
    )
})

export const pushSubscribeInput = z.object({
  subscription: z
    .object({
      endpoint: z.string().describe('The push service address the browser gave.'),
      keys: z
        .object({
          p256dh: z.string().describe('The subscription’s public key, base64url.'),
          auth: z.string().describe('The subscription’s auth secret, base64url.')
        })
        .describe('The keys the pushes are encrypted with.')
    })
    .describe('The browser’s push subscription (PushSubscription.toJSON()).'),
  deviceId
})
export const pushEndpointInput = z.object({
  endpoint: z.string().describe('The push service address of the subscription.')
})
export const restTimerInput = z.object({
  seconds: z.number().min(1).describe('How long the rest is, in seconds; at most an hour is kept.'),
  deviceId,
  next: z.string().optional().describe('What comes after the rest, shown in the push, such as the next set.')
})
export const cancelRestTimerInput = z.object({ deviceId })

export const activityInput = z.object({
  active: z.boolean().describe('True while a workout is on screen; false when it left the screen.'),
  reason: z
    .string()
    .optional()
    .describe(
      'Why it left: hidden (the app went to the background) keeps it listed a little longer; navigated, closed or anything else drops it.'
    ),
  name: z.string().optional().describe('The workout’s name.'),
  exIdx: z.number().optional().describe('Which exercise is on, counting from 0.'),
  exTotal: z.number().optional().describe('How many exercises the workout has.'),
  setsDone: z.number().optional().describe('Sets done so far.'),
  setsTotal: z.number().optional().describe('Sets in the whole workout.'),
  startedAt: z.number().optional().describe('When the workout started, ms since the epoch.')
})

export const reportInput = z.object({
  id: z.string().describe('The report’s id, made on the device, so sending it twice keeps it once.'),
  at: z.number().describe('When it was made, ms since the epoch.'),
  when: z.string().max(60).describe('The same moment as the device’s own clock shows it, with its zone.'),
  note: z.string().max(5000).optional().describe('What the person wrote about the problem.'),
  route: z.string().max(300).describe('The screen it happened on.'),
  info: z
    .record(z.string().max(60), z.string().max(500))
    .describe('Versions, the device and how the app’s last run ended, by name.'),
  trail: z.array(z.string().max(1000)).max(300).describe('What happened before it, oldest first, a line each.'),
  screenshot: z
    .object({ data: z.string().max(4_200_000).describe('A JPEG, PNG or WebP, base64.') })
    .optional()
    .describe('The screen, left out when the person did not want to send it.')
})

export const listReportsInput = z.object({
  closed: z.boolean().default(false).describe('The closed reports instead of the open ones.')
})
export const reportIdInput = z.object({ id: z.string().max(64).describe('The report’s id, from tokenReports.list.') })
export const closeReportInput = reportIdInput.extend({
  note: z.string().trim().min(1).max(500).describe('What became of it, such as the pull request that fixed it.')
})

export const usageInput = z.object({
  client: z.enum(['app', 'web']).describe('The Android app, or a browser.'),
  counts: z
    .array(
      z.object({
        day: z.iso.date().describe('The device’s own calendar day.'),
        screen: z.string().min(1).max(80).describe('The screen, without ids.'),
        name: z.string().max(90).describe('The button, in the app’s own words; empty for the screen being opened.'),
        count: z.number().int().min(1).max(100_000).describe('How often, since the last time it was sent.')
      })
    )
    .max(500)
    .describe('What was used since the last time.')
})
export const usageSummaryInput = z.object({
  days: z.number().int().min(1).max(400).default(30).describe('How many days back.')
})

/* What the phone reads from Health Connect (docs/HEALTH_DATA.md). The limits are the server's own:
   the whole body is under 5 MB like any other (server.ts MAX_BODY). */
const source = z.string().min(8).max(64).describe('The installation of the app, an id it made for itself.')
// Down to 1897, up to the end of 9999.
const moment = z.number().int().min(-2_300_000_000_000).max(253_402_300_799_999)
// Health Connect's class names: Vo2Max has a digit.
const word = z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,39}$/)
const hcId = z.string().min(1).max(200)
const place = z.string().min(1).max(4000)
export const healthCursorsInput = z.object({ source })
export const healthUploadInput = z.object({
  source,
  stream: word.describe('What the cursor is about: the record type being sent.'),
  from: place.nullable().describe('The cursor this batch goes on from, as the server holds it. Null for the first.'),
  to: place.describe('The cursor after this batch, in the phone’s own words.'),
  records: z
    .array(
      z.object({
        id: hcId.describe('Health Connect’s own id of the record.'),
        type: word.describe('The record type, such as HeartRate or SleepSession.'),
        origin: z.string().max(300).describe('The app that wrote it to Health Connect, by package name.'),
        start: moment.describe('When it starts, or was measured, ms since the epoch.'),
        end: moment.nullish().describe('When it ends; left out for a single moment.'),
        zoneOffset: z.number().int().min(-64_800).max(64_800).nullish().describe('Seconds east of UTC where it was.'),
        modified: moment.describe('When it last changed in Health Connect, ms since the epoch.'),
        data: z.record(z.string(), z.unknown()).describe('The rest of the record, its samples included.')
      })
    )
    .max(500)
    .describe('New and changed records.'),
  deleted: z.array(hcId).max(5000).describe('Ids of records deleted from Health Connect.')
})

/* What a scoped token asks of the health records (trpc/token-health.ts). */
const healthDay = z.iso.date()
const when = z.string().min(10).max(40)
const healthType = word.describe('The record type, such as HeartRate or SleepSession: tokenHealth.overview lists them.')
const healthApp = z
  .string()
  .min(1)
  .max(300)
  .refine(s => !s.includes('\0'))
  .optional()
const healthFrom = when.describe(
  'Where to start: a day (YYYY-MM-DD, from its first minute) or a time (YYYY-MM-DDTHH:MM, in the profile’s zone unless it has an offset).'
)
const healthTo = when
  .optional()
  .describe('Where to stop: a day, that day included, or a time, not included. Now if left out.')
const FIRST_APP =
  'Read this app first, by package name, wherever it has the number; the others only where it has none. If left out, the app with the most days.'
export const healthDaysInput = z
  .object({
    from: healthDay.optional().describe('The first day. 30 days up to `to` if left out.'),
    to: healthDay.optional().describe('The last day, included. Today if left out.'),
    app: healthApp.describe(FIRST_APP)
  })
  .default({})
export const healthDayInput = z.object({
  date: healthDay.describe('The day. A night is on the day it ended.'),
  app: healthApp.describe(FIRST_APP)
})
export const healthSamplesInput = z.object({
  type: healthType.default('HeartRate'),
  from: healthFrom,
  to: healthTo,
  app: healthApp.describe('Only this app’s, by package name. If left out, the app with the most days.'),
  bucketMinutes: z
    .number()
    .int()
    .min(0)
    .max(60)
    .default(5)
    .describe('Average, lowest and highest of every so many minutes, 60 at most; 0 for each sample as it was taken.'),
  limit: z.number().int().min(1).max(5000).default(1000).describe('The most buckets or samples in one answer.')
})
export const healthRecordsInput = z.object({
  type: healthType,
  from: healthFrom,
  to: healthTo,
  app: healthApp.describe('Only this app’s, by package name. Every app’s if left out.'),
  limit: z.number().int().min(1).max(500).default(100).describe('The most records in one answer.'),
  cursor: z.string().max(1000).optional().describe('The `next` of the page before.')
})
