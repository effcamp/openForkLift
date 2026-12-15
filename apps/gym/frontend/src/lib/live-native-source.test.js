// The phone's own widget code follows the same rules as the preview (lib/live-glance.ts
// glanceView). Java cannot run here, so its source is read for the rules from the 1.4.5 fixes:
// "Try it" previews that log nothing, and every tap drawn at once on the phone.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = p => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8')
const receiver = read('../../android/app/src/main/java/io/github/effcamp/forklift/WorkoutCardReceiver.java')
const card = read('../../android/app/src/main/java/io/github/effcamp/forklift/WorkoutCard.java')
const glance = read('./live-glance.ts')
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)))


describe('Android card (WorkoutCard.java)', () => {
  it('keeps the same button priority as the page', () => {
    const js = glance.match(/const PRIORITY = (\[[^\]]+\])/)[1].replace(/'/g, '"')
    const java = card.match(/PRIORITY = \{([^}]+)\}/)[1]
    expect(JSON.parse('[' + java + ']')).toEqual(JSON.parse(js))
  })
})

describe('Try it: a preview logs nothing', () => {
  it('Android: nothing queued and no rest alarm from a preview card', () => {
    expect(receiver).toMatch(/boolean preview = attrs\.optBoolean\("pv", false\);/)
    expect(receiver).toMatch(/if \(!preview\) WorkoutNotification\.queue\(ctx, move\.event\);/)
    expect(receiver).toMatch(/if \(preview\) \{[\s\S]*?\} else if \(ADD_REST/)
    // The card itself is still redrawn at once.
    expect(receiver).toMatch(/if \(!handedOff\) WorkoutNotification\.refresh\(ctx\);/)
  })
})

// The slow Lock Screen (owner, 1.4.5): a tap has to show at once and stay shown.
describe('a tap answers at once and is not drawn over', () => {
  const javaPlugin = read('../../android/app/src/main/java/io/github/effcamp/forklift/LiveActivityPlugin.java')
  it('Android: the same guard, checked and saved under the lock the buttons queue with, only for the workout the card is of', () => {
    const update = between(javaPlugin, 'public void update', 'public void end')
    const note = read('../../android/app/src/main/java/io/github/effcamp/forklift/WorkoutNotification.java')
    expect(update).toMatch(/if \(!WorkoutNotification\.saveUnlessUnseen\(ctx, attributes, state, seen\)\) \{/)
    expect(update).toMatch(/stale\.put\("stale", true\);/)
    expect(update.indexOf('saveUnlessUnseen(')).toBeLessThan(update.indexOf('WorkoutNotification.refresh('))
    // One lock for the check, the save and the buttons' queue: a tap never slips in between.
    const save = between(note, 'static boolean saveUnlessUnseen', 'static void saveState')
    expect(save).toMatch(/synchronized \(LOCK\) \{\n\s+if \(seen != null\) \{\n\s+String mine = wid\(WorkoutCard\.parse\(attributes\)\);\n\s+if \(mine\.equals\(wid\(attributes\(ctx\)\)\) && WorkoutCard\.hasUnseen\(events\(ctx\), mine, seen\)\) return false;/)
    expect(save.indexOf('return false;')).toBeLessThan(save.indexOf('putString(K_ATTRS, attributes)'))
    expect(between(note, 'static void queue', 'static JSONArray events')).toMatch(/synchronized \(LOCK\)/)
    // The page's state reaches the card by this one door.
    expect(note).not.toMatch(/static void save\(/)
    // The button queues the tap before it saves what it drew, so the guard sees it in time.
    const tap = between(receiver, 'public void onReceive', 'if (!handedOff)')
    expect(tap.indexOf('WorkoutNotification.queue(ctx, move.event)')).toBeLessThan(tap.indexOf('WorkoutNotification.saveState(ctx, move.state)'))
    expect(card).toMatch(/static boolean hasUnseen\(JSONArray events, String wid, java\.util\.Collection<String> seen\)/)
  })
})



// Previous exercise, Warm-up, Add set from the Lock Screen (owner, 1.4.5): the page draws them, so
// the button's code stays open until it has, and the page answers with no timer in between.
describe('a button only the page can draw waits for its answer', () => {
  it('the page sends that answer directly', () => {
    const js = read('./live-activity.ts')
    expect(js).toMatch(/if \(direct\) \{\s*try \{\s*sendNow\?\.\(\)\s*\}/)
    // And a tap announced during a drain is not left for a timer either.
    expect(js).toMatch(/addListener\('liveActivityEvent', \(\) => \{\s*heard = true\s*;?\s*(?:void )?drainLiveEvents\(\)\s*\}\)/)
    expect(js).toMatch(/draining = null[\s\S]{0,700}if \(heard\) (?:void )?drainLiveEvents\(\)/)
  })
})

// A locked iPhone (owner, 1.4.5): Settings said "The buttons work without unlocking". The intents
// ask for no authentication (the default lets them run on a locked device), but Apple's own page
// on these buttons says that on a locked device they stay inactive until the person
// authenticates. So Settings promises nothing more than that, in every language.
describe('what Settings says about a locked phone', () => {
  // As one line, without the line breaks the formatter puts inside a long t() call.
  const page = read('../components/LiveWidgetSettings.tsx').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')')
  const note = 'Needs iOS 17 or later. On a locked phone, iOS may ask for Face ID or your passcode first. Finish opens the app.'
  it('never promises buttons without unlocking, and names what iOS may ask for', () => {
    expect(page).not.toMatch(/without unlocking/i)
    expect(page).toContain(`ios: () => t('${note}')`)
    expect(page).toContain("t('− and + on the weight and the reps, and a tap to rate the effort.')")
  })
  it('in all 26 languages', () => {
    const dir = fileURLToPath(new URL('../locales/', import.meta.url))
    const files = readdirSync(dir).filter(f => f.endsWith('.js'))
    expect(files).toHaveLength(26)
    for (const f of files) {
      const text = readFileSync(dir + f, 'utf8')
      const line = text.split('\n').find(l => l.startsWith(`  ${JSON.stringify(note)}: `))
      expect(line, f).toMatch(/Face ID|面容 ID/)
      expect(text, f).not.toContain('"Needs iOS 17 or later. The buttons work without unlocking')
      expect(text, f).not.toContain('a tap to rate the effort, without unlocking."')
    }
  })
})
