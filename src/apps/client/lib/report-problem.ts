// Opens the problem report sheet (components/ProblemSheet.tsx), fetched when it is asked for.
// `screenshot`: whether the screen as it is now belongs to the report. From Settings it does not.
import { t } from '@forklift/core/i18n'
import { useUI } from '../store/useUI.ts'

export function reportProblem(screenshot: boolean): void {
  import('../components/ProblemSheet.tsx')
    .then(m => m.openProblemSheet(screenshot))
    .catch(() => useUI.getState().toast(t('The report could not be opened. Reload ForkLift and try again.')))
}
