// The most a plan row can ask for. A typo of 999 sets saved as it was and the next workout drew
// 999 rows (41,000 nodes, 1.6 s per tick, QA 1.4.5); these are the limits a logged workout has
// anyway (core/log-workout.ts LOG_LIMITS). Typing more settles on the limit when the field is left.
export const PLAN_MAX_SETS = 50
export const PLAN_MAX_REPS = 1000
