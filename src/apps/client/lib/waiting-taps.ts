// The taps on the workout's notification and the Home Screen widget that wait on the phone, taken in before something is
// decided about the workout (lib/forgotten-phone.ts).
import { takeLiveTaps } from './live-activity.ts'
import { takeWidgetTaps } from './widget-logger.ts'
import type { StoreState } from '../store/useStore.ts'

/** Takes in what waits. False when it is not known that all of it is in: a queue that could not be read, or a tap that has
    to wait. */
export async function takeWaitingTaps(getState: () => StoreState): Promise<boolean> {
  const [card, widget] = await Promise.all([takeLiveTaps(getState), takeWidgetTaps(getState)])
  return card && widget
}
