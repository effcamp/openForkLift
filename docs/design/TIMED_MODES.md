# Timed modes

A group of exercises can run on the clock instead of set by set: a circuit, an AMRAP, an EMOM, intervals
or the run/walk program. Each way is one **mode**: an object in a file of its own in
`src/apps/client/lib/circuit/modes/`, listed in `modes/index.ts`. The pickers, the settings sheet, the
player and the history read that list, so a mode is known by name in its own file only.

## What is shared

| File in `lib/circuit/` | What it does |
|---|---|
| `config.ts` | the clock as saved on a group's exercises (`sgCircuit`), cleaned on the way in |
| `steps.ts` | the run as a list of steps: get ready, then what the mode says |
| `run.ts` | which step is on and since when: the clock, Done, Skip, Pause, Stop |
| `session.ts` | the stations read from the workout, and what was done written back |
| `result.ts` | the score, the comparison with last time, what to ask next time |
| `program.ts` | a program that moves its own settings up (run/walk) |
| `lock.ts` | the alarms and the notification while the phone sleeps |

`lib/circuit.ts` is what the rest of the app imports. `store/useCircuit.ts` runs the clock and
`components/CircuitPlayer.tsx` shows it; neither knows the modes.

## Adding a mode

1. Write `modes/<id>.ts`. `TimedMode` in `types.ts` explains every field; `amrap.ts` is the shortest
   complete example. `step` answers what step `i` is, and `fields` are its rows in the settings sheet.
2. Add its saved shape to `CircuitCfg` in `types.ts`.
3. Add it to the list in `modes/index.ts`, where the app should show it.
4. Test it in `lib/circuit.test.js`: its steps, a run to the end, and one that is stopped early.

A mode that is another one with a plan on top (run/walk is intervals) is saved with that mode's `mode` and
a `program` of its own. Never rename or reuse an `id`: saved routines and workouts hold it, and a mode
the app does not know reads as a superset.

## Switching modes off

Settings → Workout → Fine-tuning → Timed workouts has a switch per mode. The profile keeps the ones
switched **off** (`timersOff`), so a new mode is offered until someone says otherwise. It decides only
what is offered (`lib/circuit/offered.ts`): a routine that already runs on a mode goes on as before, and its picker
still shows it. With every mode off, *Routine type* and a superset's *How it runs* are gone.
