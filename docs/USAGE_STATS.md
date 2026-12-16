# Usage counts

The app can count which of its screens and buttons are used, so that whoever works on it, people or
agents, can see what matters and what could go. The counts stay on your own server.

## Turning it on

In the server's `.env`, then `docker compose up -d`:

```sh
USAGE_STATS=true
```

The app, on the phone and in the browser, starts counting the next time it reaches the server. Turned
off again, the app stops and drops what it had not sent; what the server has stays until it is 400 days old.

## What is counted

One number per day, for the Android app and the browser apart:

| Counted | Example |
|---|---|
| A screen being opened | `/food`, `/plan/r/:id` (never which routine) |
| A button being tapped | `Scan a barcode` on `/food/add` |
| A button that shows something of yours | `(button.item)`: only what kind of thing it is |

Left out: foods, routines, exercises, numbers, anything typed, what was picked from a choice (a filter,
an option), the time of day and the order of things. Swipes, the back gesture, and the buttons of
notifications and widgets are not counted either.

Without a connection the counts wait on the device. They go up when the app starts or comes back on
screen, so the last visit is usually missing. If an answer gets lost, a batch can count twice.

## Reading it

Through the [MCP server](../src/services/mcp/README.md): `get_app_usage`, with the number of days. It needs
a token with *Problem reports and app usage* at *See*. It answers the screens and the buttons, most used
first, with the number of days each was used on and the last one.

- Only what was used is listed. The routes in `src/apps/client/App.tsx` say what else there is.
- Look at `counting_since` first: something used once a month looks unused after a week.
- Rarely used is not useless: a backup or a first setup is needed once. It is a reason to look, and the
  owner decides what is cut.

Or in the database: `select * from core.usage_daily`.

## The code

`src/apps/client/lib/usage.ts` counts and sends, `src/packages/db/usage.ts` adds up and reads,
`usage.add` and `tokenReports.usage` are the API's procedures, and the MCP tool is in
`src/services/mcp/report-tools.ts`. A new route with an id in it needs its start in `WITH_ID` in
`lib/usage.ts`; a test says so.

Why not PostHog, Umami or Plausible: they compare many users, and this is an app for one, whose server
already had everything this needs but a table.
