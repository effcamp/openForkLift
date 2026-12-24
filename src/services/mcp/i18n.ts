// The MCP server's own words: tool help, errors and names.
type Entry = string | readonly string[] | Readonly<Record<string, string>>

// The entries that are not a plain string, and what t() returns for them.
interface Lists {
  weekday_names: readonly string[]
  policy_names: Readonly<Record<string, string>>
  muscle_names: Readonly<Record<string, string>>
}

const COPY: Record<string, Entry> = {
  tool_list_routines:
    "List the workout routines saved in the user's ForkLift profile (the same list the Plan screen shows). Each routine is a named set of exercises with set/rep targets. Use this to discover the plan structure before diving into a specific routine or today's workout.",
  tool_get_routine:
    "Get the full exercise list for a single routine (the same view the routine editor shows). Returns mode (reps/time/cardio); cardio includes `minutes`, `speed` in `speed_unit` (canonical kmh), and `incline` when set; also set/rep/weight targets (a `pyramid` list of per-set rep targets, 'max' meaning as many reps as possible, when the exercise uses pyramid sets, with `pyramid_rest_sec` and `pyramid_weight` per set where planned, 0 meaning the exercise's rest or last time's weight), superset links, any per-exercise custom increment or Epley deload factor, and each exercise's own rest in seconds (absent means it inherits the global rest timer). Use routine_id from list_routines.",
  tool_get_week_plan:
    'Show the user\'s training plan. `days` is the authoritative answer to "what is planned when": the next seven dates from today with the routines planned for each (a date can hold several — a combined day) and how each was decided: a coach-week session ("coach"), a session the user pinned to that date ("pinned"), a one-off routine override ("override"), a "rest" override ("rest_override"), the weekday plan ("weekday"), nothing in the user\'s own loop of routines ("open": not a rest day, the user trains whatever is next in the loop when they can) or nothing in a weekday plan ("rest"). `coach_week` is the current coach week when one is running (a week written by an external planner through the API, never by the app): its sessions are done IN ORDER on whatever days the user trains (no weekday attached), the first undone one is today\'s session, a session can be pinned to a date, and `waiting` means the week starts on `starts_on`. `weekdays` is the user\'s own weekly plan keyed by JS getDay() (Sunday=0 … Saturday=6, the ForkLift state convention) — in a coach week it holds only the routines the user planned themselves, which ride along beside the coach-week session. While the user\'s own loop of routines runs it can still list routines of that loop, saved from before it: they are not planned on those weekdays then, `days` says what is.',
  tool_list_workouts:
    "List recent finished workouts, newest first. Each item summarises the date, exercise count, sets done / planned, total volume (in the user's unit), duration and whether PRs were set. `short_on_time_minutes` marks a session the user shortened on purpose for that many minutes: its fewer sets are not misses. `easy_session` marks one the user made easier for that day: lighter on purpose, its heavy top sets optional, and without any effect on the next targets. Use this before drilling into a specific date with get_workout.",
  tool_get_workout:
    'Get the full breakdown of one workout: every exercise, its mode (reps/time/cardio), the target, and per-set labels (e.g. "5 @ 60 kg", "1:30 · 20 kg"). `made_easier` marks an exercise of an easy session: lighter or without its top set on purpose, no miss and no loss of strength. Identify it by workout_id (from list_workouts) or by date. Use list_workouts first if you don\'t know either.',
  tool_get_bodyweight:
    "Get the body-weight log: one entry per day, chronological, with the day's weight, current goal, deltas vs goal (signed positive = above goal), and a latest summary. A day can hold several weigh-ins: each entry lists them under `readings` with their local time (HH:MM, null when unknown), and the day's `weight` is the one the profile's daily-value setting picks (`daily_value`: first = morning, avg = average of the day, last). A long log comes as its latest days, and `cut` says how to get the rest. What a scale measured besides the weight is in get_measurements. Useful for \"am I trending toward my weight goal?\" questions.",
  tool_estimate_1rm:
    'Estimate one-rep max using Epley, Brzycki or Lombardi formulas. If an exercise_id is given, returns the all-time best estimate for that exercise with the source set (weight × reps + date) and the trend across history. If no exercise_id is given, returns a PR table across all reps-mode exercises (sorted highest first). Refuses to guess above {cap} reps — above that, formulas diverge past 10% and "work capacity" is read instead of "maximal strength".',
  tool_muscle_balance:
    'Show which muscles the user has trained in a period, ranked by "effective sets" (volume in kg is intentionally not used — 100 kg leg press vs 12 kg lateral raise say nothing about which muscle worked harder). Reports worked muscles with a 0-4 relative level (1 = some work, 4 = most worked) and the muscles trained zero times in that period — useful for "what am I neglecting?" questions. Give `period` for a window ending today, or `from` and/or `to` for any dates, e.g. last month or the week before a deload.',
  tool_preview_session:
    "Preview the session a routine will actually open with — the numbers the user will see after the progression policy and their training history have overridden the routine's own targets. This is NOT the same as get_routine: a routine storing \"squat 3x8 @ 60kg\" can open at 75kg because the policy progressed or deloaded from that routine's last logged session. The reps are the routine's own unless a policy that moves reps moved them, or the profile starts planned sessions from the last session (starts_from). Always call this (not get_routine) before telling someone what weight they are about to lift, or before judging whether an edit to a routine had any effect. Returns, per exercise, the planned target, the policy's decision and its stated reason, the opening set rows, and where each number came from. Defaults to today's scheduled routine.",
  arg_routine_id: 'The id from list_routines.',
  arg_from_workouts: 'Inclusive start date YYYY-MM-DD. Defaults to no lower bound (list most recent).',
  arg_from_bodyweight: 'Inclusive start date YYYY-MM-DD.',
  arg_to: 'Inclusive end date YYYY-MM-DD. Defaults to today.',
  arg_workout_limit: 'Max items to return. Defaults to 25.',
  arg_workout_date:
    'The workout date as YYYY-MM-DD. If two sessions share that date, the answer lists them instead and asks for a workout_id.',
  arg_workout_id: 'The id from list_workouts. Preferred: it names one session even on a day with two.',
  arg_estimate_exercise:
    'An exercise id from list_routines or get_workout entries. If omitted, returns a full PR table.',
  arg_formula: 'Formula to use. Defaults to {formula}.',
  arg_period: 'window ending today: last 7 days, last 30 days, or all-time. Not with from/to.',
  arg_preview_routine: 'Routine to preview. Defaults to the routine scheduled for `date`.',
  arg_preview_date:
    'Date the session would be started on, YYYY-MM-DD. Affects which routine is scheduled and any one-off day override. Defaults to today.',
  date_format: 'must be YYYY-MM-DD',
  invalid_date: 'not a date the calendar has (YYYY-MM-DD)',
  no_state: 'no synced state yet: sign in at least once from a device so the ForkLift server has this profile',
  no_routine: 'no routine with id {id}',
  no_workout_id: 'no workout with id {id}',
  no_workout_date: 'no workout on {date}',
  need_workout_selector: 'get_workout needs either workout_id or date',
  ambiguous_workouts:
    '{count} workouts were logged on {date} — call get_workout again with one of these workout_id values.',
  no_routine_scheduled: 'no routine is scheduled for this date (rest day)',
  estimate_note:
    'Estimates use the {formula} formula. Cap at {cap} reps applies; r=1 is treated as the measurement, not an estimate.',
  no_qualifying_sets:
    'This exercise has logged sets, but none of them qualify: every set was above the {cap}-rep cap, or carried no weight. That is not the same as never having trained it.',
  unknown_exercise:
    "No exercise with id {id} exists — not in the catalogue, not among this profile's custom exercises, and nothing is logged against it. Check the id against list_routines or a get_workout entry.",
  no_completed_sets: 'No completed sets logged for this exercise.',
  weekday_names: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  policy_names: {
    off: 'No automatic progression',
    linear: 'Linear progression',
    greyskull: 'Greyskull LP',
    double: 'Double progression',
    triple: 'Triple progression',
    time: 'Add time'
  },
  source_programme: "the running programme's %1RM target for this week, from the best estimated 1RM",
  source_progression: 'the progression policy overrode the routine',
  source_confirmed_weight: 'your confirmed working weight for this exercise',
  source_last_session:
    'carried over from the last time this routine had this exercise (or any routine, if this one never has)',
  source_routine_plan: "the routine's own target",
  muscle_names: {},
  tool_get_measurements:
    "Get the body measurements logged on the Measurements screen: one entry per day, oldest first, with the fields measured that day (a field not measured is absent, never 0) and the day's note, plus `change` per field between its first and last reading in the window and the `latest` entry. In `change`, `delta` is only the difference of two readings. `beyond_error` says whether a tape can tell it from no change at all: true, it is more than the measuring error (`error.smallest_change`, in cm); false, it is not, so say that no change can be seen, and call it neither progress nor a loss, nor a trend; null, nobody knows this field's error, so give both readings and don't say whether it changed. State it as a fact, without praise or judgement of the body. Built-in fields use these keys: {keys}; `labels` names every field returned. A custom field is keyed `other:<id>`. `units` says what each value is in, always the stored unit: lengths in cm, masses in kg, body fat in %, blood pressure in mmHg, pulse in bpm, null for a custom field without a unit. `scale` has what the user's scale worked out with their weigh-ins (body fat, water, muscle and so on), as one line a day under `columns`, a missing value left empty. A scale measures only weight and electrical resistance (`ohm`) and works out the rest from them with height, age and sex, so these values largely follow the weight, and they cannot tell lost fat from lost muscle: never conclude that from them. Its `change`, over the days that are here, compares the trend on the first and the last day (`value` is the trend, not that day's reading). There `beyond_error` is true when that is more than the user's own weigh-ins scatter, false when it is about the same, and null when there are too few weigh-ins to tell; `delta` alone says nothing in the last two cases. `other_source`, when it is there, names the days in the rows whose values came from another device with another formula: a step between those days and the others is not a change of the body, and `change` leaves them out. A body fat among the entries was measured or typed by the user. Convert for the user if their profile shows inches or pounds.",
  arg_measurement_fields:
    'Only these fields, by key ("waist", "other:ab12") or by name ("Waist"). Defaults to every field with a reading in the window.',
  arg_from_balance:
    'Inclusive start date YYYY-MM-DD of a window of dates, instead of `period`. Omit with `to` for everything up to `to`.',
  arg_to_balance:
    'Inclusive end date YYYY-MM-DD of a window of dates, instead of `period`. Defaults to today when `from` is given.',
  balance_period_or_dates: 'give period or from/to, not both',
  balance_needs_window: 'muscle_balance needs period, or from and/or to',
  from_after_to: 'from ({from}) is after to ({to})',
  no_measurements: 'no measurements logged in this window',
  cut_days: 'Only the latest {n} of {all} days are here. For the ones before, call again with to: "{to}".',
  scale_needs_bodyweight:
    'What the scale measured with a weigh-in belongs to the weigh-in: the user has to allow Body weight as well for it to be here.'
}

export type Params = Record<string, string | number | null | undefined>

export function t<K extends keyof Lists>(key: K, params?: Params): Lists[K]
export function t(key: string, params?: Params): string
export function t(key: string, params: Params = {}): Entry {
  const value = COPY[key] ?? key
  // A list or a map of names (weekday_names, policy_names, muscle_names) comes back as it is.
  if (typeof value === 'object') return value
  return value.replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match))
}
