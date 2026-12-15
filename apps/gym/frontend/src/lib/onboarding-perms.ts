// The phone app's first-start permission steps: right after "Use on this device" or a finished
// pairing, one short screen per thing the OS has to be asked about, each with one Continue that
// leads to the OS dialog (views/PermissionSteps.tsx renders them). The OS dialog alone says
// nothing about why; asked cold, mid-rest, people tap "Don't allow" and the rest timer never reaches the lock screen.
//
// A step is { id, state(), request() }. state() answers 'prompt' when there is something to
// ask, anything else ('granted', 'denied', 'unsupported') skips the step: never a screen for a
// permission already given, nor for one the OS will not show a dialog for any more. Each step is
// shown once per device, whatever the answer in the OS dialog.
import { readStored, strings } from './stored.ts'
import { MOBILE } from './mobile.ts'
import { askNotifPermissionOnce } from './rest-alert.ts'

export const SEEN_KEY = 'gym_onboard_perms_seen'

/** What a step's state() answers: only 'prompt' shows its screen. */
export type StepState = 'prompt' | 'granted' | 'denied' | 'unsupported'
export interface PermStep {
  id: string
  state: () => Promise<StepState>
  request: () => Promise<unknown>
}

const readSeen = (): string[] => readStored(strings, SEEN_KEY) ?? []
export function markStepSeen(id: string) {
  const seen = readSeen()
  if (seen.includes(id)) return
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, id]))
  } catch {
    /* shown again next first start, which is rare */
  }
}

async function notificationState(): Promise<StepState> {
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const p = await LocalNotifications.checkPermissions()
    return p.display === 'granted' ? 'granted' : p.display === 'denied' ? 'denied' : 'prompt'
  } catch {
    return 'unsupported'
  }
}

export const STEPS: PermStep[] = [
  // The same request the first rest makes (rest-alert.ts): it asks through LocalNotifications,
  // which is POST_NOTIFICATIONS on Android 13+, and records the answer so the first rest does not ask a second time.
  { id: 'notifications', state: notificationState, request: () => askNotifPermissionOnce() }
]

/** The steps this device still has to see, in order. Empty off the phone app. */
export async function pendingSteps(steps: readonly PermStep[] = STEPS, mobile = MOBILE): Promise<PermStep[]> {
  if (!mobile) return []
  const seen = readSeen()
  const out: PermStep[] = []
  for (const s of steps) {
    if (seen.includes(s.id)) continue
    if ((await s.state().catch(() => 'unsupported')) === 'prompt') out.push(s)
  }
  return out
}
