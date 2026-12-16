// Settings → Look & Home: the dark theme's background and the accent (src/packages/theme, a Look).
// Two choices that go together in any way; both are kept in the profile, like the theme.
import { ACCENTS, colour, lookOf, type Accent, type Background } from '@forklift/theme'
import { t } from '@forklift/core/i18n'
import type { State } from '@forklift/core/model'
import { resolveTheme } from '../lib/look.ts'
import { Row, Segmented } from './ui.tsx'

const backgrounds = (): { value: Background; label: string }[] => [
  { value: 'black', label: t('Black') },
  { value: 'charcoal', label: t('Charcoal') },
  { value: 'grey', label: t('Grey') }
]
const accentNames = (): Record<Accent, string> => ({
  yellow: t('Yellow'),
  orange: t('Orange'),
  pink: t('Pink'),
  violet: t('Violet'),
  blue: t('Blue'),
  teal: t('Teal'),
  plain: t('Black and white')
})

export default function LookRows({ S, update }: { S: State; update: (fn: (s: State) => void) => void }) {
  const look = lookOf(S)
  const mode = resolveTheme(S.theme)
  const names = accentNames()
  return (
    <>
      {/* The light theme has one background, so there is nothing to pick while it is always on. */}
      {S.theme !== 'light' && (
        <Row
          icon="layout"
          iconTint="var(--grey)"
          title={t('Background')}
          subtitle={S.theme === 'system' ? t('While the phone is in dark mode.') : undefined}
        >
          <Segmented
            className="seg-inline"
            options={backgrounds()}
            value={look.background}
            onChange={v =>
              update(s => {
                s.themeBackground = v
              })
            }
          />
        </Row>
      )}
      <Row
        icon="palette"
        iconTint="var(--acc)"
        title={t('Accent colour')}
        value={names[look.accent]}
        className="lrow-swatches"
      >
        <fieldset className="swatches" aria-label={t('Accent colour')}>
          {(Object.keys(ACCENTS) as Accent[]).map(a => (
            <button
              key={a}
              type="button"
              aria-pressed={look.accent === a}
              aria-label={names[a]}
              className={'swatch' + (look.accent === a ? ' on' : '')}
              style={{ color: colour('acc', mode, { accent: a }) }}
              onClick={() =>
                update(s => {
                  s.themeAccent = a
                })
              }
            />
          ))}
        </fieldset>
      </Row>
    </>
  )
}
