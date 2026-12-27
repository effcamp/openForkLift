# Deload weeks without a programme (1.4.5)

`src/packages/core/deload-cycle.ts`. A programme has deload weeks of its own; this is for everyone
training plain routines.

- **On a rhythm**: Settings → Advanced → Deload weeks, every 4, 5, 6 or 8 weeks, counted from the
  week it was set (the deloads are weeks N, 2N, …). Home shows next week's deload with *Push it
  back a week* and *Skip this one*, and this week's with *Not this week*.
- **Suggested**: Settings → Advanced → Suggest a deload when I need one (on by default). Home asks
  "Make next week one?" when the signals below say so. Never with a programme running, never with
  a deload this or next week, never within 3 weeks of the last one, at most once a week.
- **What a deload week does** (`lib/session-start.ts`): every lifting exercise of a routine trains
  60 % of its work sets (at least one) at last session's weight and the routine's reps, and the
  entry is `noProg`, so the week neither raises nor lowers anything. The workout's progression
  line says "Deload week: 2 of 3 sets, same weight".

State: `S.deloadCycle = { every, from, auto, shift, extra, skip, dismissed }`, one whole setting.

## The daily-form hook (for the check-in feature)

The automatic trigger reads two signals over the last 14 days:

1. **Performance**: best estimated 1RM per exercise, the last 14 days against the 14 before.
   "Falling" when at least 60 % of the exercises logged in both windows dropped by 2 % or more
   (at least 2 exercises compared).
2. **Daily form**, through a hook this file defines and does not fill itself:

```js
import { setDailyFormSource } from '@forklift/core/deload-cycle'

// source(S, fromIso, toIso) -> [{ d: 'YYYY-MM-DD', score: 0..1 }], 1 = feeling great.
// Days without a check-in are left out. Register once at start-up.
setDailyFormSource((S, from, to) => myCheckins(S).filter(c => c.d >= from && c.d <= to)
  .map(c => ({ d: c.d, score: c.score })))
```

Falling numbers trigger it, whatever the check-ins say. A day that scores under 0.4 is rough, and four of them in the window
trigger it too when the numbers stand still, never when they climb. Good days change nothing: they never hold a suggestion back
(#631; an average did, and nearly every day is a good one now that a day is fine unless it is said otherwise). A source that throws
reads as no data.

The daily check-in (lib/daily-form.ts) is that source: `registerDailyFormSource()` runs in start.tsx and hands over each
answered day as 1 with nothing wrong, 0.5 with one thing wrong and 0 with two or more (tired, sore, stressed or a headache, slept
badly). So a rough day is one with two things wrong: being sore alone is what training does. Only what was said counts, not the
hours of a watch, and a day without an answer is left out.
