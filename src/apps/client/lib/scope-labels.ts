import { t } from '@forklift/core/i18n'
import type { TokenLevel } from '@forklift/contract/tokens'

// The words for each scoped-token category and level (Settings → API tokens, the assistant's
// consent screen). Keys are English source strings, like every t().
export const categoryLabel = (id: string): string =>
  (
    ({
      metrics: t('Key numbers'),
      workouts: t('Workouts'),
      plans: t('Plans & routines'),
      bodyweight: t('Body weight'),
      measurements: t('Body measurements'),
      photos: t('Progress photos'),
      notes: t('Notes'),
      nutrition: t('Nutrition'),
      reports: t('Problem reports and app usage'),
      health: t('Health data'),
      cycle: t('Cycle tracking')
    }) as Partial<Record<string, string>>
  )[id] || id
export const levelLabel = (lv: string): string =>
  (
    ({ off: t('Off'), view: t('See'), suggest: t('Suggest'), apply: t('Change directly') }) as Partial<
      Record<string, string>
    >
  )[lv] || lv

/** What a level hands over, said where it is picked, for the categories whose name does not tell. */
export const levelNote = (id: string, lv: TokenLevel): string | undefined => {
  if (id === 'nutrition' && lv === 'view')
    return t(
      'Reads your food diary with its drinks and supplements, your targets, the weekly check-in, your foods, saved meals and recipes. Changes nothing.'
    )
  if (id === 'nutrition' && lv === 'apply')
    return t(
      'Reads all your food data. Logs, changes and deletes diary entries. Creates and changes recipes. Adds and corrects foods: one it adds can be seen by every account on this server. Saves your own portions, your own names for foods and what a cup of a food weighs. It can’t delete a recipe or a food, or change your targets, check-ins or supplements.'
    )
  if (lv !== 'view') return undefined
  if (id === 'health')
    return t(
      'Everything the phone sent from Health Connect, with its history: heart rate, sleep, steps, energy, workouts, weight and body measurements, blood pressure and glucose, food and notes from other apps. Weight and food are in it even when they are off above. Cycle tracking is not.'
    )
  if (id === 'cycle')
    return t(
      'What the phone sent from Health Connect about your cycle: periods, flow, ovulation tests, cervical mucus, basal temperature and sexual activity.'
    )
  return undefined
}
