/* What each kind of health record holds (docs/HEALTH_DATA.md): the readers' list of types, in the
   units the phone sends (HealthExport.java). Only a type listed here can be read, so a new one has to
   say first whether it is part of cycle tracking, which needs a scope of its own
   (packages/contract/tokens.ts). services/api/test/health-types.test.js compares it with the phone's. */

export interface HealthType {
  /** What it is, for whoever reads the overview. */
  about: string
  /** The fields of `data` that hold the measurement; the unit is in the name. */
  values: readonly string[]
  /** For a record of many readings: the list in `data`, and what its values are named. */
  samples?: { key: 'samples' | 'deltas'; unit: string }
  /** Cycle tracking: read only with the scope `cycle`, never with `health`. */
  cycle?: true
}

const ESTIMATE = 'the device’s estimate, not a measurement'
const samples = (unit: string, key: 'samples' | 'deltas' = 'samples') => ({ values: [key], samples: { key, unit } })

export const HEALTH_TYPES: Readonly<Record<string, HealthType>> = {
  Weight: { about: 'Body weight', values: ['kg'] },
  BodyFat: { about: 'Body fat; from a scale it is an estimate', values: ['percent'] },
  LeanBodyMass: { about: 'Lean mass; from a scale it is an estimate', values: ['kg'] },
  BoneMass: { about: 'Bone mass; from a scale it is an estimate', values: ['kg'] },
  BodyWaterMass: { about: 'Body water; from a scale it is an estimate', values: ['kg'] },
  BasalMetabolicRate: { about: `Energy used at rest, ${ESTIMATE}`, values: ['kcalPerDay'] },
  Height: { about: 'Height', values: ['meters'] },
  SleepSession: { about: `Sleep; the stages are ${ESTIMATE}`, values: ['stages'] },
  RestingHeartRate: { about: 'Resting heart rate', values: ['bpm'] },
  HeartRateVariabilityRmssd: { about: 'Heart rate variability (RMSSD)', values: ['rmssdMs'] },
  OxygenSaturation: { about: 'Oxygen saturation', values: ['percent'] },
  RespiratoryRate: { about: 'Breaths a minute', values: ['breathsPerMinute'] },
  Vo2Max: { about: `VO2 max, ${ESTIMATE}`, values: ['mlPerMinutePerKg'] },
  BodyTemperature: { about: 'Body temperature', values: ['celsius'] },
  SkinTemperature: { about: 'Skin temperature above or below a baseline', ...samples('deltaCelsius', 'deltas') },
  BloodPressure: { about: 'Blood pressure', values: ['systolicMmHg', 'diastolicMmHg'] },
  BloodGlucose: { about: 'Blood glucose', values: ['mmolPerLiter'] },
  ExerciseSession: { about: 'Workouts, with segments and laps', values: ['exerciseType'] },
  PlannedExerciseSession: { about: 'Planned workouts: a plan, nothing measured', values: ['exerciseType', 'blocks'] },
  MindfulnessSession: { about: 'Mindfulness sessions', values: ['mindfulnessType'] },
  Nutrition: { about: 'Food as other apps and ForkLift wrote it; nutrients in grams', values: ['kcal', 'grams'] },
  Hydration: { about: 'Drinks', values: ['liters'] },
  FloorsClimbed: { about: 'Floors climbed', values: ['floors'] },
  ElevationGained: { about: 'Height climbed', values: ['meters'] },
  WheelchairPushes: { about: 'Wheelchair pushes', values: ['count'] },
  StepsDaily: { about: 'A day’s steps, with two apps on one walk counted once', values: ['count'] },
  Steps: { about: 'Steps as each app wrote them; two apps can hold the same walk', values: ['count'] },
  Distance: { about: 'Distance; two apps can hold the same walk', values: ['meters'] },
  ActiveCaloriesBurned: { about: `Energy used by moving, ${ESTIMATE}`, values: ['kcal'] },
  TotalCaloriesBurned: { about: `All energy used, rest included, ${ESTIMATE}`, values: ['kcal'] },
  StepsCadence: { about: 'Steps a minute', ...samples('stepsPerMinute') },
  CyclingPedalingCadence: { about: 'Pedal turns a minute', ...samples('rpm') },
  Power: { about: 'Power', ...samples('watts') },
  Speed: { about: 'Speed', ...samples('metersPerSecond') },
  HeartRate: { about: 'Heart rate through the day', ...samples('bpm') },

  BasalBodyTemperature: { about: 'Basal body temperature', values: ['celsius'], cycle: true },
  MenstruationPeriod: { about: 'Periods: when they start and end', values: [], cycle: true },
  MenstruationFlow: { about: 'Menstrual flow', values: ['flow'], cycle: true },
  IntermenstrualBleeding: { about: 'Bleeding between periods', values: [], cycle: true },
  CervicalMucus: { about: 'Cervical mucus', values: ['appearance', 'sensation'], cycle: true },
  OvulationTest: { about: 'Ovulation tests', values: ['result'], cycle: true },
  SexualActivity: { about: 'Sexual activity', values: ['protectionUsed'], cycle: true }
}

/** ForkLift's own records in Health Connect. */
export const FORKLIFT = 'io.github.effcamp.forklift'

/** Health Connect's numbers for the stages of a night. */
export const SLEEP_STAGES: readonly string[] = [
  'unknown',
  'awake',
  'asleep',
  'out of bed',
  'light',
  'deep',
  'rem',
  'awake in bed'
]

/** Health Connect's numbers for kinds of workout. */
export const EXERCISE_TYPES: Readonly<Record<number, string>> = {
  0: 'other workout',
  2: 'badminton',
  4: 'baseball',
  5: 'basketball',
  8: 'biking',
  9: 'biking stationary',
  10: 'boot camp',
  11: 'boxing',
  13: 'calisthenics',
  14: 'cricket',
  16: 'dancing',
  25: 'elliptical',
  26: 'exercise class',
  27: 'fencing',
  28: 'football american',
  29: 'football australian',
  31: 'frisbee disc',
  32: 'golf',
  33: 'guided breathing',
  34: 'gymnastics',
  35: 'handball',
  36: 'high intensity interval training',
  37: 'hiking',
  38: 'ice hockey',
  39: 'ice skating',
  44: 'martial arts',
  46: 'paddling',
  47: 'paragliding',
  48: 'pilates',
  50: 'racquetball',
  51: 'rock climbing',
  52: 'roller hockey',
  53: 'rowing',
  54: 'rowing machine',
  55: 'rugby',
  56: 'running',
  57: 'running treadmill',
  58: 'sailing',
  59: 'scuba diving',
  60: 'skating',
  61: 'skiing',
  62: 'snowboarding',
  63: 'snowshoeing',
  64: 'soccer',
  65: 'softball',
  66: 'squash',
  68: 'stair climbing',
  69: 'stair climbing machine',
  70: 'strength training',
  71: 'stretching',
  72: 'surfing',
  73: 'swimming open water',
  74: 'swimming pool',
  75: 'table tennis',
  76: 'tennis',
  78: 'volleyball',
  79: 'walking',
  80: 'water polo',
  81: 'weightlifting',
  82: 'wheelchair',
  83: 'yoga'
}
