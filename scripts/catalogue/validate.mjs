#!/usr/bin/env node
// Checks catalogue/ (run by CI on every pull request, and by build.mjs before it writes anything):
//
//   node scripts/catalogue/validate.mjs
//
// Problems are printed one per line as "<file>: <what is wrong>", so a contributor sees exactly
// which exercise to fix.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const list = s => s.split(',').map(x => x.trim()).filter(Boolean)

// The words the app filters and maps. A new value needs app support first (a muscle
// the body map can draw, an equipment chip), so it is added here on purpose.
export const BODY_PARTS = list('back, cardio, chest, lower arms, lower legs, neck, shoulders, upper arms, upper legs, waist, full body')
export const EQUIPMENT = list('body weight, dumbbell, cable, barbell, leverage machine, band, smith machine, kettlebell, weighted, stability ball, ez barbell, assisted, sled machine, medicine ball, rope, roller, massage ball, resistance band, bosu ball, olympic barbell, wheel roller, upper body ergometer, skierg machine, hammer, stationary bike, tire, trap bar, elliptical machine, stepmill machine, suspension trainer, sandbag, landmine, weight plate, clubbell, macebell')
// The shoulder names its head since 1.4.5 (#638); plain "delts" and "shoulders"
// still read as the whole shoulder, for an exercise whose head nobody has decided yet.
export const TARGETS = list('abs, pectorals, biceps, glutes, front delts, side delts, rear delts, delts, triceps, upper back, lats, calves, quads, forearms, cardiovascular system, hamstrings, spine, traps, adductors, serratus anterior, abductors, levator scapulae, obliques, hip flexors, shins')
export const SECONDARY = list('front delts, side delts, rear delts, shoulders, deltoids, rear deltoids, rotator cuff, chest, upper chest, triceps, biceps, brachialis, forearms, wrists, wrist flexors, wrist extensors, grip muscles, back, upper back, lats, latissimus dorsi, rhomboids, trapezius, traps, lower back, core, abdominals, obliques, lower abs, hip flexors, glutes, quadriceps, hamstrings, adductors, inner thighs, groin, calves, soleus, shins, ankles, ankle stabilizers, feet, hands, sternocleidomastoid')
export const CATEGORIES = list('strength, stretching, mobility, plyometrics, cardio, olympic, calisthenics, pilates, yoga, combat, isometric, rehab')
export const MUSCLES = list('trapezius, front-delts, side-delts, rear-delts, deltoids, chest, lats, upper-back, serratus, biceps, triceps, forearm, abs, obliques, lower-back, gluteal, quadriceps, hamstring, adductors, hip-flexors, calves, tibialis')
// Kit the equipment field cannot name because the exercise's own equipment is something else: a
// dumbbell fly also needs a bench, an inverted row a bar. The app's profile checklist has these
// two (src/apps/client/lib/equipment.ts ACCESSORIES), and reads most of them off the name.
export const NEEDS = list('bench, pull-up bar')
// The machine an exercise is done on (#923), for the four equipment values that are machines. An
// equipment profile can then say "leg press yes, leg extension no". One kind per exercise: the
// machine you need to do it, so a 45° sled leg press and a lever leg press are both "leg-press",
// while a Smith leg press is "smith". "other" is the named fallback for a machine that has no card
// of its own; "none" marks an "assisted" row that needs no machine (a partner, a band, a towel).
// The app's cards (src/apps/client/lib/machine-kinds.ts) hold the same list, a test compares them.
export const MACHINE_EQUIPMENT = list('leverage machine, sled machine, smith machine, assisted')
export const MACHINE_KINDS = list('leg-press, hack-squat, squat-machine, belt-squat, leg-extension, leg-curl, calf-raise, hip-thrust, hip-abduction, glute-machine, chest-press, pec-deck, shoulder-press, lateral-raise, triceps-machine, lat-pulldown, seated-row, t-bar-row, biceps-curl, back-extension, smith, assisted-pullup, ab-machine, push-sled, cardio, pilates, other, none')
// #251: what an exercise trains, finer than the body map. `pattern` is the movement, `mechanics`
// says whether several joints move under load, and `muscles` gives each muscle its rough share of
// the work (the shares add up to 1). Each fine muscle belongs to one body-map muscle; the build
// adds the shares up per body-map muscle, so the map, the explorer and volume per muscle read them.
export const PATTERNS = list('squat, hinge, lunge, hip-extension, hip-abduction, hip-adduction, knee-extension, knee-flexion, calf-raise, horizontal-push, vertical-push, dip, horizontal-pull, vertical-pull, upright-row, pullover, shrug, chest-fly, lateral-raise, front-raise, rear-fly, elbow-flexion, elbow-extension, wrist, carry, trunk-flexion, anti-extension, anti-rotation, rotation, olympic')
export const MECHANICS = list('compound, isolation')
export const FINE_MUSCLES = Object.freeze({
  'upper-traps': 'trapezius',
  'mid-traps': 'upper-back',
  'lower-traps': 'upper-back',
  rhomboids: 'upper-back',
  'front-delts': 'front-delts',
  'side-delts': 'side-delts',
  'rear-delts': 'rear-delts',
  'rotator-cuff': 'rear-delts',
  'upper-chest': 'chest',
  'mid-chest': 'chest',
  'lower-chest': 'chest',
  serratus: 'serratus',
  lats: 'lats',
  biceps: 'biceps',
  brachialis: 'biceps',
  brachioradialis: 'forearm',
  'forearm-flexors': 'forearm',
  'forearm-extensors': 'forearm',
  'triceps-long': 'triceps',
  'triceps-lateral-medial': 'triceps',
  'rectus-abdominis': 'abs',
  obliques: 'obliques',
  'erector-spinae': 'lower-back',
  'glute-max': 'gluteal',
  'glute-med': 'gluteal',
  'rectus-femoris': 'quadriceps',
  vasti: 'quadriceps',
  hamstrings: 'hamstring',
  adductors: 'adductors',
  'hip-flexors': 'hip-flexors',
  gastrocnemius: 'calves',
  soleus: 'calves',
  tibialis: 'tibialis',
})
const KEYS = ['id', 'name', 'bodyPart', 'equipment', 'machineKind', 'target', 'secondaryMuscles', 'category', 'pattern', 'mechanics', 'muscles', 'emphasis', 'hold', 'assisted', 'track', 'needs', 'description', 'instructions', 'muscleMap', 'femaleVariant', 'maleVariant', 'variantOf', 'textSource']

const slugOf = p => p.replace(/\s+/g, '-') + '.json'

// Reads catalogue/exercises/: every entry, and which file each id is in.
function readExercises(exDir, say) {
  // One file per body part, named after it ("upper legs" is upper-legs.json): a list of entries in id
  // order (by number). A drawing of another exercise ("variantOf") sits in that exercise's file.
  const exercises = []
  const fileOf = new Map() // id -> file name
  const parts = new Map(BODY_PARTS.map(p => [slugOf(p), p]))
  for (const f of fs.readdirSync(exDir).sort()) {
    const file = 'catalogue/exercises/' + f
    if (!parts.has(f)) { say(file, `file name must be a body part: ${[...parts.keys()].join(', ')}`); continue }
    let list
    try { list = JSON.parse(fs.readFileSync(path.join(exDir, f), 'utf8')) } catch (err) { say(file, 'not valid JSON: ' + err.message); continue }
    if (!Array.isArray(list)) { say(file, 'must be a list of exercises: [ { "id": ... }, ... ]'); continue }
    let prev = 0
    for (const e of list) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) { say(file, 'every entry must be an object { "id": ... }'); continue }
      if (typeof e.id !== 'string' || !/^\d{4,5}$/.test(e.id)) { say(file, `${JSON.stringify(e.id)}: "id" must be a 4 or 5 digit number in quotes, e.g. "0001"`); continue }
      if (fileOf.has(e.id)) { say(file, `${e.id}: id already used in catalogue/exercises/${fileOf.get(e.id)}`); continue }
      if (Number(e.id) < prev) say(file, `${e.id}: entries must be in id order (by number), it comes after ${String(prev).padStart(4, '0')}`)
      prev = Number(e.id)
      fileOf.set(e.id, f)
      exercises.push(e)
    }
  }
  // The build's output depends on this order: ids as text, the order of the old one-file-per-id
  // names ("10000" before "1001"), so the built catalogue did not change when the files merged.
  exercises.sort((a, b) => (a.id < b.id ? -1 : 1))
  return { exercises, fileOf }
}

// The links between an exercise and its drawing on a female figure.
function checkVariants(exercises, fileOf, where, say) {
  const ids = new Map(exercises.map(e => [e.id, e]))
  for (const e of exercises) {
    const file = where(e)
    // A female drawing is either a hidden entry of this exercise ("variantOf") or, for two
    // exercises that both shipped before v1.4.0 and keep their own ids, the other one pointing back.
    const fem = e.femaleVariant && ids.get(e.femaleVariant)
    if (e.femaleVariant && fem?.variantOf !== e.id && fem?.maleVariant !== e.id) say(file, `"femaleVariant" ${e.femaleVariant} must be an entry with "variantOf": "${e.id}" or "maleVariant": "${e.id}"`)
    if (e.maleVariant && ids.get(e.maleVariant)?.femaleVariant !== e.id) say(file, `"maleVariant" ${e.maleVariant} must name this entry as its "femaleVariant"`)
    if (e.variantOf && ids.get(e.variantOf)?.femaleVariant !== e.id) say(file, `"variantOf" ${e.variantOf} must name this entry as its "femaleVariant"`)
    if (e.variantOf && ids.has(e.variantOf) && fileOf.get(e.variantOf) !== fileOf.get(e.id)) say(file, `a drawing goes in the file of the exercise it draws, catalogue/exercises/${fileOf.get(e.variantOf)}`)
  }
}

const isText = s => typeof s === 'string' && s.trim() === s && s.length > 0

// What an exercise is: its name, body part (and so its file), equipment, muscles and category.
function checkKind(e, file, say) {
  if (!isText(e.name) || e.name !== e.name.toLowerCase()) say('"name" must be lowercase text without surrounding spaces')
  if (!BODY_PARTS.includes(e.bodyPart)) say(`"bodyPart" must be one of: ${BODY_PARTS.join(', ')}`)
  else if (slugOf(e.bodyPart) !== file) say(`"bodyPart" is "${e.bodyPart}", so it goes in catalogue/exercises/${slugOf(e.bodyPart)}`)
  if (!EQUIPMENT.includes(e.equipment)) say(`"equipment" must be one of: ${EQUIPMENT.join(', ')}`)
  if (MACHINE_EQUIPMENT.includes(e.equipment) ? !MACHINE_KINDS.includes(e.machineKind) : e.machineKind != null)
    say(MACHINE_EQUIPMENT.includes(e.equipment)
      ? `"machineKind" must be one of: ${MACHINE_KINDS.join(', ')} (a machine exercise needs one; "other" when no card fits)`
      : '"machineKind" is only for machine equipment (' + MACHINE_EQUIPMENT.join(', ') + ')')
  if (!TARGETS.includes(e.target)) say(`"target" must be one of: ${TARGETS.join(', ')}`)
  if (!Array.isArray(e.secondaryMuscles) || e.secondaryMuscles.some(m => !SECONDARY.includes(m)))
    say(`"secondaryMuscles" must be a list of: ${SECONDARY.join(', ')}`)
  if (e.category != null && !CATEGORIES.includes(e.category)) say(`"category" must be one of: ${CATEGORIES.join(', ')}`)
}

// How it is logged: held, assisted, by distance, and the kit it needs.
function checkLogging(e, say) {
  if (e.hold != null && e.hold !== true) say('"hold" is true (an exercise only ever held, logged by time) or left out')
  // #1220: the weight logged is help, so less is harder (lib/exercises.ts isAssisted). Without it
  // only a leverage machine with "assisted" in its name reads that way.
  if (e.assisted != null && e.assisted !== true) say('"assisted" is true (the weight logged takes weight off you, so progression goes down) or left out')
  // Carries, sleds and sprints planned in metres (Reddit, #1011/#1012): the app starts them by distance.
  if (e.track != null && e.track !== 'distance') say('"track" is "distance" (a carry, a sled or a sprint, logged in metres) or left out')
  if (e.track != null && e.hold) say('"track" and "hold" do not go together: a hold is logged by time')
  if (e.needs != null && (!Array.isArray(e.needs) || !e.needs.length || e.needs.some(x => !NEEDS.includes(x)) || new Set(e.needs).size !== e.needs.length))
    say(`"needs" is a list of: ${NEEDS.join(', ')} (kit the name does not mention), or left out`)
}

function checkText(e, say) {
  if (typeof e.description !== 'string') say('"description" must be text (may be empty)')
  if (!Array.isArray(e.instructions) || e.instructions.some(s => !isText(s))) say('"instructions" must be a list of steps (text)')
  if (e.textSource !== 'exercisedb') {
    // Text written for openGym follows the app's copy rules; the imported text is left as it came.
    const texts = [e.name, e.description, ...(e.instructions || [])]
    if (texts.some(s => typeof s === 'string' && s.includes('—'))) say('no em dash (—) in exercise text, use a comma or a full stop')
    if (!e.description) say('"description" is empty')
    if ((e.instructions || []).length < 2) say('"instructions" needs at least two steps')
  }
}

function checkMuscles(e, say) {
  if (e.pattern != null && !PATTERNS.includes(e.pattern)) say(`"pattern" must be one of: ${PATTERNS.join(', ')}`)
  if (e.mechanics != null && !MECHANICS.includes(e.mechanics)) say('"mechanics" is "compound" or "isolation"')
  if (e.muscles != null) checkShares(e, say)
  if (e.emphasis != null && (!isText(e.emphasis) || e.emphasis.includes('—'))) say('"emphasis" is one or two sentences of text (no em dash), or left out')
  if (e.muscleMap) checkMuscleMap(e.muscleMap, say)
}

function checkShares(e, say) {
  const m = e.muscles
  const entries = m && typeof m === 'object' && !Array.isArray(m) ? Object.entries(m) : []
  const bad = entries.filter(([k, v]) => !Object.hasOwn(FINE_MUSCLES, k) || typeof v !== 'number' || !(v > 0 && v <= 1) || Math.abs(Math.round(v * 100) - v * 100) > 1e-9)
  if (!entries.length || bad.length) say(`"muscles" maps muscles (${Object.keys(FINE_MUSCLES).join(', ')}) to a share above 0 and at most 1, in hundredths`)
  const sum = entries.reduce((a, [, v]) => a + (typeof v === 'number' ? v : 0), 0)
  if (entries.length && Math.abs(sum - 1) > 0.005) say(`"muscles" shares add up to ${Math.round(sum * 100) / 100}, they must add up to 1`)
  if (e.muscleMap) say('"muscles" and "muscleMap" do not go together: "muscles" draws the map, remove "muscleMap"')
  if (e.pattern == null || e.mechanics == null) say('an exercise with "muscles" also needs "pattern" and "mechanics"')
}

function checkMuscleMap(m, say) {
  for (const k of ['primaries', 'secondaries']) if (m[k] && (!Array.isArray(m[k]) || m[k].some(x => !MUSCLES.includes(x)))) say(`"muscleMap.${k}" must list body-map muscles: ${MUSCLES.join(', ')}`)
  if (m.bodyPart && !BODY_PARTS.includes(m.bodyPart)) say('"muscleMap.bodyPart" is not a body part')
  if (m.weights && Object.entries(m.weights).some(([k, v]) => !MUSCLES.includes(k) || typeof v !== 'number' || v < 0 || v > 1)) say('"muscleMap.weights" maps body-map muscles to numbers from 0 to 1')
}

export function validateCatalogue(dir) {
  const problems = []
  const exDir = path.join(dir, 'exercises')
  const say = (file, msg) => problems.push(`${file}: ${msg}`)
  const { exercises, fileOf } = readExercises(exDir, say)
  const where = e => `catalogue/exercises/${fileOf.get(e.id)}: ${e.id}`
  for (const e of exercises) {
    const file = where(e)
    const sayHere = msg => say(file, msg)
    for (const k of Object.keys(e)) if (!KEYS.includes(k)) sayHere(`unknown field "${k}"`)
    if (e.variantOf) continue // a drawing of another exercise: no text of its own
    checkKind(e, fileOf.get(e.id), sayHere)
    checkLogging(e, sayHere)
    checkText(e, sayHere)
    checkMuscles(e, sayHere)
  }
  checkVariants(exercises, fileOf, where, say)
  const seen = new Map()
  for (const e of exercises) {
    if (e.variantOf || typeof e.name !== 'string') continue
    if (seen.has(e.name) && e.textSource !== 'exercisedb') say(where(e), `name "${e.name}" is already used by ${seen.get(e.name)}`)
    else seen.set(e.name, e.id)
  }

  return { exercises, problems }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../catalogue')
  const { exercises, problems } = validateCatalogue(dir)
  if (problems.length) { console.error(problems.join('\n')); console.error(`\n${problems.length} problem(s)`); process.exit(1) }
  console.log(`catalogue OK: ${exercises.length} entries`)
}
