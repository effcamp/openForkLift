# How your targets are worked out

ForkLift shows every rule behind your numbers, in the app (the "How your numbers are calculated" screen)
and here. These are starting points from published research, not medical advice; every target can be set
by hand.

```mermaid
flowchart TD
  p["Your profile<br>sex, age, height, trend weight"] --> rmr["Resting energy<br>Mifflin-St Jeor"]
  rmr --> guess["First guess<br>resting energy × activity factor"]
  log["Your food log<br>+ weigh-ins"] -->|"about two weeks of data"| measured["Measured burn<br>what you ate − energy stored or lost"]
  guess --> burn{"What you burn"}
  measured -->|"replaces the guess"| burn
  burn --> goal["Your goal<br>pace in kg a week × 7,700 kcal ÷ 7"]
  goal --> floor["Never under a safe floor<br>1,200 to 1,500 kcal"]
  floor --> macros["Protein, fat, carbs<br>fibre and water"]
  macros --> checkin(["Weekly check-in<br>moves halfway toward the new numbers"])
  checkin -.->|"next week"| log
```

| Step | Rule |
|---|---|
| Resting energy | The Mifflin-St Jeor equation, with your trend weight. What you burn lying still for a day. |
| A normal day | Resting energy times an activity factor: 1.25 mostly sitting, 1.4 mixed, 1.6 on your feet, plus 0.05 for each training day a week. Only the first guess. |
| Measured burn | What you ate, minus the energy your trend weight gained or lost. It replaces the formula as soon as there is enough data. Workouts, steps and a fast metabolism are already inside that number. |
| A day that counts | One with nothing missing: every main meal has something in it, or you said you skipped it, and every food states its kcal. Snacks and meals you seldom log are not missed. A meal with nothing in it is asked about for a week on the Diary ("Skipped it", "Log it", "Don't remember"); until you answer, the day is left out. It is never filled in or counted as zero (`src/packages/food/lib/full-days.ts`). |
| How sure it is | Grows over four weeks of good data, and fades over six without any, so an old number does not pass for a new one. |
| Your goal | Your pace in kg a week times 7,700 kcal, spread over seven days. Never under a safe floor of 1,200 to 1,500 kcal. |
| Protein, fat, carbs | Protein per kg of body weight: 2.0 g when losing, 1.8 g when gaining, 1.6 g when holding. Fat is a quarter of your energy and at least 0.6 g per kg. Carbs take what is left. |
| Fibre and water | 14 g of fibre per 1,000 kcal, at least 25 g. 35 ml of water per kg, between 1.5 and 4 litres. |
| Training | Workout calories are shown but never added to your target. The measured burn already contains them. |
| Weekly check-in | New targets once a week, every number explained. It moves only halfway each time, so one odd week cannot yank you around. You can pause it. |
