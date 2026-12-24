# Walks the watch noticed

A watch notices walks by itself and its app saves them to Health Connect. ForkLift suggests them on Home and adds one only
when asked to (issue #594). The rules are `src/apps/client/lib/walks.ts`, the card `components/WalkCard.tsx`, the reading
`lib/health-sync.ts` (`readSport`) and `HealthWalk.java`.

## What is offered

With *Runs, rides and matches from other apps* switched on (Settings, *Integrations*, *Health Connect*), a session of the type
walking (or wheelchair) that

- took ten minutes or more, is over, and started in the last seven days;
- was not written by ForkLift itself;
- isn't from the time of a workout logged here, the running one included, or of another activity that has a start time. Up to five
  minutes in common are allowed: a watch ends the walk to the gym after the workout has begun;
- has no answer yet.

One card, the newest walk first, and the next one after an answer. Two apps that saved the same walk: the longer one. A walk
nobody answers goes away after the seven days. With the switch off nothing is offered and Home says nothing about it.

What waits is kept in this phone's file and read again each time, so a walk the watch app changed, deleted or saved late
follows by itself. A browser has no Health Connect and shows no card.

## The answer

*Add* makes the walk an activity. *No* is remembered. Both sync, and both can be taken back from the message that follows.

The answer is kept in the profile's `activities`, under an id made from the walk's start, so two phones that both add it write the same
record. A *No* is `{ at, end, no: true }`. It has the time and not only the id because a watch app may save the same walk again
with another id or other times: **a walk at the time of an answered one is that one**. A walk that was added and later removed
leaves the same behind. Two phones that both add one before they sync, each with another start, make two records; only the longer counts and
shows (`activitiesOf`). A hike another app saves later for the time of an added walk is left out.

An app from before this reads a *No* as nothing, and an added walk as *Other sport* with its title and minutes. It keeps both as they are. Only
editing the walk there drops the calories and makes it another sport.

## What an added walk is

An activity: in History and the calendar, in the cardio week and the goals for *Any cardio* and *Walk*. It is no workout, so a loop, the plan
and records don't change. It is never written back to Health Connect, where it came from.

**It tires no muscle.** A daily walk would keep the legs from ever reading as rested, and would count as the day the legs were last trained.

**It doesn't change the food target.** The measured burn already contains it ([NUTRITION_TARGETS](NUTRITION_TARGETS.md)).

*Walk* is also in *Log an activity*, for the ones the watch missed.

## Calories

The numbers are an estimate, made from the records of the app that saved the walk and nothing else. In this order:

1. **Active calories** that cover the walk: energy above rest.
2. **Total calories** that cover the walk, less what resting costs. Some watches write no total for a walk but the energy of every
   minute of the day, rest included. Then the same minutes say what this body burns at rest: the quietest tenth of the 24 hours up to
   the end of the walk, the night among them. That needs twelve hours of them. This part is ForkLift's arithmetic, not the watch's.
3. **Total calories** as they are, shown as *rest included*.

"Cover" is at least 90% of the walk, by one record for all of it or by short ones; a long record says nothing about the part of it in the
walk. Anything less is **missing, never 0**. Health Connect's own totals are not used, because it fills gaps with an estimate.

The activity keeps `kcal` (above rest) or `kcalWithRest`, never both, so every device shows the same. Changing the minutes drops it: it was
measured for the others.

Calories and distance (`km`, the sum of the app's records in the walk) have permissions of their own. The card asks with *Show calories*, once.
Without them a walk works all the same; they can be allowed later in Health Connect. They are read again until the walk is a day old, since a watch
may send its minutes after the walk.
