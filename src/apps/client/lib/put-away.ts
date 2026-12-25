// Putting shopping away: each barcode the scanner reads goes into the pantry, and its card says what it
// was. The camera never waits for an answer. A card only changes while it is the one shown, so a slow
// lookup never covers what was scanned after it; what nobody knows is counted, and waits in the pantry.
import { t } from '@forklift/core/i18n'
import { pantry, pantryFood, pantryPlace, pantryRead, type Outcome } from '../store/usePantry.ts'
import { namesNow } from '../store/useFoodNames.ts'
import { canonicalBarcode, FOOD_SCAN_FORMATS, formatOf } from './food-barcode.ts'
import { shownName } from './food-names.ts'
import { scannerError } from './food-scan.ts'
import { scanMany, type ScanCard, type ScannedCode } from './scan.ts'
import type { Food } from '@forklift/contract/food/types'

interface Seen {
  code: string
  card: Omit<ScanCard, 'tally'>
  food?: Food
  /** what taking it back goes back to; null when this scan changed nothing, `unsent` when nobody can say yet */
  was: 'new' | 'usedUp' | 'unsent' | null
  unknown: boolean
  undone?: true
}

/** As this person sees it named everywhere else. */
const calledNow = (f: Food) => shownName(namesNow(), f.id, f.name)

const UNDO = () => ({ id: 'undo', label: t('Undo') })

/** One time with the scanner: what a code and a button do. */
export function putAwaySession(say: (c: ScanCard) => void, close: () => void) {
  const seen: Seen[] = []
  let fill: string | null = null
  const tally = () => {
    // a product scanned again counts once
    const kept = [...new Map(seen.filter(s => s.was && !s.undone).map(s => [s.code, s])).values()]
    if (!kept.length) return ''
    const unknown = kept.filter(s => s.unknown).length
    const all = t('{0} put away', kept.length)
    return unknown ? `${all} · ${t('{0} not known yet', unknown)}` : all
  }
  const show = () => {
    const last = seen.at(-1)
    if (last) say({ ...last.card, tally: tally() })
  }

  const told = (s: Seen, r: Outcome, before: 'home' | 'usedUp' | null) => {
    if (!r.done) {
      if (before === 'home') return
      s.was = before ?? (pantryRead() ? 'new' : 'unsent')
      s.card = {
        title: s.card.title,
        text: r.busy
          ? t('Too many lookups in the last minute. It is kept, and looked up soon.')
          : t('No connection. It is kept, and looked up later.'),
        buttons: [UNDO()]
      }
      return
    }
    // nothing changed, unless an earlier scan of this one is what put it there
    s.was = r.was === 'home' ? null : r.was
    s.unknown = !r.food
    if (r.food) s.food = r.food
    if (r.food)
      s.card = {
        title: calledNow(r.food),
        text: [r.food.brand, r.was === 'home' ? t('Already in your pantry') : t('In your pantry')]
          .filter(Boolean)
          .join(' · '),
        buttons: s.was ? [UNDO()] : []
      }
    else
      s.card = {
        title: t('Not known yet'),
        text: t('Its barcode is kept. Fill it in now, or later from the pantry.'),
        buttons: [{ id: 'fill', label: t('Fill in') }, ...(s.was ? [UNDO()] : [])]
      }
  }

  const scanned = async (c: ScannedCode) => {
    const code = canonicalBarcode(c.value, formatOf(c.fmt))
    if (!code) return
    const before = pantryPlace({ barcode: code })
    const known = pantryFood(code)
    const title = known ? calledNow(known) : code
    const s: Seen = { code, card: { title, text: t('Looking it up'), buttons: [] }, was: null, unknown: false }
    if (before === 'home') s.card.text = t('Already in your pantry')
    seen.push(s)
    show()
    try {
      const r = await pantry.put({ barcode: code })
      if (!s.undone) told(s, r, before)
    } catch (e) {
      s.card = { title, text: (e as Error).message, buttons: [] }
    }
    show()
  }

  const pressed = (id: string) => {
    const s = seen.at(-1)
    if (!s) return
    if (id === 'fill') {
      fill = s.code
      close()
    } else if (id === 'undo' && s.was) {
      if (s.was === 'unsent' && !pantry.cancel({ barcode: s.code })) {
        // it was sent after all, and may have been there before
        s.was = null
        s.card = { ...s.card, text: t('In your pantry'), buttons: [] }
        return show()
      }
      // by the food, once it is known: another one may carry the barcode as well
      const what = s.food ? { food: s.food } : { barcode: s.code }
      if (s.was !== 'unsent') (s.was === 'usedUp' ? pantry.usedUp(what) : pantry.forget(what)).catch(() => {})
      s.undone = true
      s.card = { title: s.card.title, text: t('Taken out again'), buttons: [] }
      show()
    }
  }
  return { scanned: (c: ScannedCode) => void scanned(c), pressed, result: () => ({ fill }) }
}

/** Opens the scanner until the person is done. `fill`: the barcode they want to fill in now. */
export async function putAway(): Promise<{ fill: string | null }> {
  let session: ReturnType<typeof putAwaySession> | undefined
  try {
    await scanMany(
      { formats: FOOD_SCAN_FORMATS, done: t('Done'), hint: t('Hold a barcode in the frame') },
      (say, close) => (session = putAwaySession(say, close))
    )
  } catch (e) {
    throw scannerError(e)
  }
  return session?.result() ?? { fill: null }
}
