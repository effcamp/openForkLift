# Combined routines

More than one routine in one workout: a weekday that holds several (Plan), or **Add routine** in the
workout's ⋮ menu. Code: `src/apps/client/lib/session-merge.ts` (`buildCombinedEntries`,
`deriveSessionName`) and `src/apps/client/lib/day-sessions.ts`.

**There is no "combined routine".** A combined session is the entries of its routines, one after the
other in the order they were chosen. An exercise that is in two of them stays twice. The same routine
cannot be added twice.

| Data | Shape |
|---|---|
| `S.week[weekday]` | a list of routine ids, in order. An old profile may hold one id as a plain string, and every reader takes both |
| `S.weekApart[weekday]` | `true`: each routine of that day is a session of its own, with its own Start |
| `S.dayPlan[iso]` | one routine id, or `'rest'`. Never a list, so changing one date of a combined day picks a single routine |
| `active.routineIds`, `workout.routineIds` | the routines of the session. `workout.routineId` is the first of them, for older readers |
| `entry.rid` | the routine an entry came from |
| `entry.noProg` | `true` when that routine is excluded from progression |

Rules that hold everywhere:

- A rest day is a **missing key** in `S.week`. Removing a day's last routine deletes the key; nothing
  writes an empty list.
- Planned days count days, not routines.
- An exercise added during a workout takes the `rid` and `noProg` of the exercise it is added beside. A
  swap keeps those of the one it replaces. A session without routines has no `rid`.
- `noProg` is set when the session is built and never changed afterwards. `entryExcluded(workout, entry)`
  in `src/packages/core/history.ts` is the one test for it: it also reads the old flag on a whole workout
  (`excludeFromProgression`). It keeps an entry out of the next prescription and of "Last time", not out
  of records or charts: a set you did is a fact.
- The session's name is the routines' names joined with " + ", and from four on the first two and
  "+ N more". Its icon is the first routine's.
