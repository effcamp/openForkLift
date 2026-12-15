# Wave 2 design: one login, one day note, per-record gym sync

_Written 2026-12-14 against `main` at 389aebf. Tracks [#57](https://github.com/effcamp/openForkLift/issues/57),
FEATURES.md §2, §8 and §15._

Wave 2 has three pieces, each its own PR, in this order:

1. **One login**: one owner account with a password, and a device token for each phone.
2. **One day note**: the gym's day notes and nutrition's day notes become one note per day.
3. **Per-record gym sync**: the gym app syncs record by record with an outbox, in place of
   pushing the whole profile document.

Everything here is judged against the end state of Wave 3, because 0.1.0 ships only the merged
app. Anything that exists only for the two separate apps is skipped, not rebuilt.

## Where Wave 3 ends up

- **One API** at one origin, written in TypeScript on `node:http`, with Drizzle ORM and postgres.js.
  Handlers take a Web `Request` and return a `Response`, the shape nutrition's Next.js route
  handlers already have, so those handlers move over with few changes. The gym's handlers are
  rewritten as their data moves to Postgres. Next.js, its pages and nutrition's WebView shell go.
- **One Postgres** with a schema per domain: `gym`, `nutrition`, and a small `core` schema for
  the things that belong to neither: the owner, device tokens, scoped API tokens, OAuth clients
  and the day note. Migrations come from drizzle-kit and only roll forward.
- **The gym app is the shell**, offline-first, with an outbox for every write. Its local store
  stays the source of truth on the phone, and the server is where devices meet.
- One-time import at the switch: the gym's `db.json` and `state-<uid>.json` into `core` and `gym`,
  and nutrition's existing tables into `nutrition` (and `core` for its day notes).

Each Wave 2 piece below says what it builds now, what Wave 3 keeps from it, and what is thrown away.

## 1. One login

**Now.** The gym API has passkeys, an optional password (`PASSWORD_LOGIN`), browser cookies
(HMAC-signed, stateless), pairing codes that turn into a phone's token, device links and
recovery codes. Nutrition has its own users, passkeys, passwords and database sessions.

**Model.**

- **The owner.** One account per server, made on first start-up with a name and a password
  (at least 10 characters, the gym's `password.js` rules and argon2id hash; scrypt before #100). Sign-up closes once it
  exists, as it does today.
- **Browser sign-in.** Name and password give an HttpOnly session cookie (`__Host-` on HTTPS).
- **Phone sign-in.** The app asks for the server address and the password, and gets a
  **device token**: 32 random bytes, sent as `Authorization: Bearer`, stored on the server only
  as its SHA-256 with a label ("Pixel 9"), when it was made and when it was last used. It ends
  after 180 days without a use (`DEVICE_IDLE_DAYS`), and once it is 30 days old
  (`DEVICE_ROTATE_DAYS`) `GET /api/me` hands the app a replacement, saved before it is sent, which
  takes over at its first use. Until then the old one keeps working, so a lost answer costs
  nothing (another is offered a day later), and it lasts ten minutes past the switch for the
  requests the app had already started (#100). Settings lists
  the devices and can revoke one.
- **Browser sessions use the same table** as device tokens, with a `kind` of `browser` and a
  90-day sliding expiry. One table and one check serve every request; "sign out everywhere"
  deletes the rows. This replaces the gym's stateless cookies, which could only be revoked all
  at once (the `sv` counter).
- **Changing the password** needs the current one and ends every other session and device token.
- **Lockout.** `recover.js` through the admin socket sets a new password instead of minting a
  passkey recovery code. It is run on the server, so it needs no other proof.
- **Kept as they are:** scoped API tokens (`tokens.js`) and the OAuth server, for MCP.

**Cut:** passkeys (WebAuthn, `@simplewebauthn/server`, `passkeys-store.js`, the passkey step-up),
device links and their QR codes, pairing codes (the phone signs in with the password itself),
the e-mail address on the account, `PASSWORD_LOGIN` (the password is the only way in), and
deleting the account (one owner per server: "Reset everything" already wipes the data, and
removing the server removes the owner).

**Nutrition** gets no new auth work. Its passkey routes go with the gym's, since they are a cut
either way, and the rest of its login is retired with Next.js in Wave 3. Until then it keeps its
own password sign-in for development.

**Wave 3 keeps** the whole model: the `core.owner` and `core.sessions` tables take the rows from
`db.json` in the import. Token hashes move as they are, so phones stay signed in across the switch.
**Thrown away:** only the `db.json` storage code for sessions, a few dozen lines.

## 2. One day note

**Now.** The gym keeps `S.dayNotes[iso] = { tag, text, _ts }` in the profile document. A tag
(sick, travelling, rest day, injured) or a line of text, on today or an earlier day, mostly on
days off. Any note excuses the day from the missed-day nudge (`lib/nudge.ts`, `api/nudge.js`).
Nutrition keeps `day_notes (user_id, date, text)` for "dinner out" and shows it in the weekly
check-in.

**Model.** One note per date: `{ date, tag?, text }`, text up to the gym's `NOTE_MAX`. It is
about the day, not about training or food, so it shows on Home and in History for any day,
trained or not, and the food screens show the same note when they arrive in Wave 3.

**Change in meaning:** only a **tag** excuses a day from the nudge. A line of text alone
("dinner out") no longer silences a missed-workout reminder, now that food notes share the
field. Notes already stored keep their text; a text-only note on a day off will start counting
as a missed day again. This is the one behaviour change in Wave 2, and it is easy to undo.

**Now, in code:** the gym app's note sheet opens from any day, the nudge rule changes on both
copies (`lib/nudge.ts` and `api/nudge.js`, with their mirrored tests), and the Journal keeps
reading the notes. Nutrition's Next.js note screen is left alone: it is retired in Wave 3.

**Wave 3 keeps** the model as `core.day_notes (date primary key, tag, text, updated_at)`.
The import takes the gym's notes and nutrition's `day_notes`; on a date that has both, the texts
are joined with " · " and the gym's tag is kept. Nothing is thrown away.

## 3. Per-record gym sync

**Now.** The gym app pushes its whole profile (`PUT /api/data`, often megabytes, gzip) with the
revision it last saw. On a 409 it merges the two copies field by field (`lib/sync-merge.ts`,
1,300 lines, mirrored in `api/sync-stamps.js`) and pushes again. The server stores one JSON file.

**Model.**

- **Records.** The profile is split into records of a few kinds, each with a stable id:
  `workout`, `routine`, `custom_exercise`, `programme`, `weigh_in`, `measurement`, `day_form`,
  `gym_card`, `equipment_profile`, and keyed settings (`setting:<name>`, one record per key of
  `exWeights`, `plates`, `barWeights` and the other stamped maps). The active workout stays on
  the device until it is finished, as it does today.
- **Outbox.** Every local write puts `{ kind, id, data | deleted, baseVersion, opId }` in an outbox
  kept in the app's local store, next to the profile it keeps today. A sender drains it whenever the server answers,
  in batches, with `opId` as the idempotency key, so a retry never applies a write twice.
  Logging a set or a meal never waits for it.
- **Server.** `POST /api/gym/sync` takes a batch of changes and returns, for each, the new
  `version` or a conflict with the server's copy. `GET /api/gym/sync?since=<cursor>` returns every
  record changed after the cursor, deletions included as tombstones. The cursor is a single
  increasing number (a Postgres sequence), so a device asks only for what it has not seen.
- **Conflicts.** A change whose `baseVersion` is not the record's current version is merged on
  the server with the same per-field rule the app uses now (`_f` stamps, newest edit wins,
  deletions win over older edits), and the merged record comes back. The rules move from
  whole-document merging to one-record merging, so most of `sync-merge.js` goes: unit
  conversion and reset handling become one-off operations (a unit switch rewrites the records,
  a reset deletes them), not merge rules.
- **Storage.** One table per kind in the `gym` schema, each with `id`, `version`, `seq`,
  `updated_at`, `deleted_at`, a `data jsonb` with the record as the app knows it, and the few
  columns that queries need lifted out of it (a workout's date and exercise ids, a weigh-in's date
  and weight). Sets stay inside the workout's `data` for now; SQL views read them out for MCP and
  the cross-domain views, and splitting them into their own table later does not change the sync
  protocol.

**This piece is cheaper inside Wave 3, and should be its first step.** Per-record sync needs a
store that can find and change one record, which the gym API's JSON file is not: building record
tables, sequences and tombstones on top of `state-<uid>.json` would all be thrown away a few
weeks later, along with the migration of devices onto it. So piece 3 is built straight on
Postgres: the gym API gets drizzle and postgres.js, the `gym` schema and the one-time import of
the JSON files, and the new sync endpoints, in the same series of PRs. That is the start of
Wave 3's "one shared Postgres" line, pulled forward. The API code it adds is TypeScript in the
shape the single API uses, so it moves over when nutrition's handlers join.

The cut-over is one-way: once a device has switched to the record sync, `PUT /api/data` answers
410 and the app runs the import itself on its first sync, from its own copy, if the server has
no records yet. Old builds are not supported across it; there is one phone.

## Order and size

| Piece | PRs | Touches | Validation |
|---|---|---|---|
| 1 One login | 2: API (routes, tables, recover.js), app (sign-in, Settings → Devices) | gym API, gym app, nutrition passkey routes | API tests, app tests, browser check, Android build |
| 2 One day note | 1 | gym app, `api/nudge.js` | app tests, nudge parity tests, browser check |
| 3 Per-record sync | 3 to 4: Postgres and the `gym` schema with the import; sync endpoints; the app's outbox and pull; removing document sync | gym API, gym app | API tests on Testcontainers, app tests, a two-device e2e check, Android build |

## Not in Wave 2

The single API process itself, the gateway, moving nutrition's tables and handlers, the food
screens in the app, and the cross-schema views: all Wave 3, in #57's order.
