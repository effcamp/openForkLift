# Food and weight

*Stats → Body → Food and weight* answers one question: does the food I log explain what my scale does?
Nothing is typed for it. It reads the diary, the weigh-ins and the scale's body fat, which the phone
takes from Health Connect. Issue #335 has the reasons; [NUTRITION_TARGETS.md](NUTRITION_TARGETS.md) has the
estimate it builds on.

```mermaid
flowchart TD
  diary["Diary<br>full days only"] --> burn
  scale["Weigh-ins"] --> trend["Trend weight"]
  trend --> burn["What you burn<br>the check-in's estimate"]
  burn -->|"as known before the week"| expected["Expected change<br>(eaten − burned) × 7 ÷ 7,700"]
  diary --> expected
  trend --> real["Real change<br>trend, Sunday to Sunday"]
  expected --> verdict{"The last four<br>finished weeks"}
  real --> verdict
  fat["Scale's body fat"] --> direction["Going down, steady, up"]
```

## One estimate, one trend

`burnOf` in `src/packages/food/modules/checkin/service.ts` works out the burn and the trend weight from
everything logged in the last two years, up to yesterday. The check-in, this screen and the MCP tools all
read it, so they show the same numbers. The trend line on the weight charts (Home, Stats) is the same rule,
run on the device (`src/packages/core/weight-trend.ts`).

## Why the burn comes from before the weeks

The burn is worked out from food and weight. Hold a week against a burn that already includes that week
and the two always seem to agree: the estimate has quietly absorbed the mistake. So each week is compared
with the burn as it stood on the Sunday before it, and the verdict with the burn before its first week.

## The rules (`src/packages/food/lib/food-weight.ts`)

| What | Rule |
|---|---|
| A week counts | Monday to Sunday, finished, with four full days and two weigh-ins. |
| The verdict | The last four finished weeks, at least three of which count, and a burn that was at least half sure before them. From the first day of logging that takes about two months. |
| Agree, roughly, apart | Expected and real change within 0.15 kg a week, within 0.3 kg, or further. |
| The gap in kcal | The difference times 7,700, over seven days, to the nearest 10. Above zero: the scale says more was eaten, or less burned, than the log does. |
| Settling | When a week's eating differs from the week before by more than 15 %, that week and the next are left out: glycogen and water move first. |
| Body fat | Only its direction over 28 days, from eight readings on, with 0.5 points as the least that counts as a change. Fat and lean mass are the two trends multiplied, and shown with "about". Values typed in Body measurements are not used. |
| How long to go | The rest is played through: typical days, all logged and weighed, until there would be an answer. |

The limits come from simulated people whose real burn and intake are known
(`src/packages/food/test/unit/food-weight.test.ts`). With everything logged, about one in thirty is told
"does not match" by chance; someone who stops logging 300 kcal a day sees a gap of about that size.

## The day of a scale reading

A reading is a moment, and only the phone knows which day that was where the person stood. It writes the day
into the reading once (`dateBodyComp` in `src/apps/client/lib/body-fat.ts`): the day of the weigh-in from the
same step on the scale, else the day in the phone's zone. The server only uses readings that have one.

## What it does not do

It does not change targets (that is the check-in), count watch calories, predict a date, or ask for anything
to be typed. Strength next to food and weight is a later step.
