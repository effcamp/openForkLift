# The API contract

The server and the phone app are updated separately, so for a while an older app talks to a newer
server. That is fine as long as the newer server still understands what the app sends, and the app can
read what comes back. When it can't, syncing has to wait until the app is updated. The contract tells
the two apart. Nothing keeps old routes or old shapes alive beyond that (#272).

Two files in `src/packages/contract`:

- **`api.json`**: a snapshot of what the app and the server exchange. Generated, never edited.
- **`breaking.ts`**: one line for each change that broke older apps. How many there are is the contract's
  number, `CONTRACT`. The same number on both sides means they can sync.

## After a change

```sh
pnpm contract        # writes the snapshot and compares it with the last release's
```

Commit what it writes. If it lists breaking changes, first try to keep the old shape working: an
optional field instead of a required one, a new field beside the old one. If breaking is right, commit
the line it added to `breaking.ts`. Several breaking changes between two releases need only one line.

`pnpm check` and every PR run `pnpm contract --check`, which fails when either file is behind.

## What breaks

| | Fine | Breaking |
| --- | --- | --- |
| **Calls** | a new one | one removed, or a query that became a mutation |
| **What the app sends** | a new optional field, a looser limit, one more allowed value | a new required field, a removed field, another type, a tighter limit, one fewer allowed value |
| **What the app reads** | a new field | a field removed or possibly missing now, another type, one more possible value |
| **Stored records** (the profile) | a new field | as for what the app reads: the server passes records on as they are |

A call that is removed breaks nobody when no app with the current number makes it: `NOBODY_CALLS` in
`scripts/contract.mjs` names those, each with how that is known (`sync.pull` and `sync.push`, #502).

## What it can't see

Note these by hand with `pnpm contract --breaking "<what changed>"`:

- **A change of meaning**: the same field with another unit, default, rounding, or sense of null.
- **The REST routes**: sign-in, photo and video uploads, the food and health exports, the nudge check.
- **Fields typed `unknown`**, and rules checked in the code instead of the input schema.

The calls for scoped tokens (`tokenData`, `tokenFood`, `tokenHealth`, `tokenReports`) are left out: the MCP server uses them, not the
app, and it is updated together with the API.

## What happens when the numbers differ

The app says its number with every call. When the server's is another one, the server answers the sync
calls, every change to food and health uploads with a 503 and the code `contract` (`src/services/api/trpc/init.ts`).
The app keeps what it has, says that ForkLift or the server has to be updated, and sends everything once
both have the same number. Looking things up, signing in and problem reports go on working.

## How it works

`scripts/contract.mjs` takes the inputs from the Zod schemas, and the answers and the profile from the
TypeScript types. TypeScript 7 has no JavaScript API to read types with, so this one script uses
TypeScript 6 (`typescript-api` in the root `package.json`). `scripts/contract-diff.mjs` compares two
snapshots; its tests are beside it.
