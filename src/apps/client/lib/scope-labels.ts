import { t } from '@forklift/core/i18n'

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
      reports: t('Problem reports and app usage')
    }) as Partial<Record<string, string>>
  )[id] || id
export const levelLabel = (lv: string): string =>
  (
    ({ off: t('Off'), view: t('See'), suggest: t('Suggest'), apply: t('Change directly') }) as Partial<
      Record<string, string>
    >
  )[lv] || lv
