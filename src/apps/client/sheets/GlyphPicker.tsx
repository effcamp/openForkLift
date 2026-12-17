import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { glyphOf, GLYPH_GROUPS } from '../lib/glyphs.ts'
import { ui } from './shared.ts'

/* ============================ glyph picker ============================ */
// Grouped by what the glyph means for a training day, so picking one is a scan
// of four short rows rather than a hunt through twenty loose icons.
export const glyphPicker = (current: string | null | undefined, onPick: (glyph: string) => void) => {
  const cur = glyphOf(current)
  return ui().openSheet(close => (
    <>
      <h3>{t('Pick an icon')}</h3>
      {GLYPH_GROUPS.map(g => (
        <div key={g.key} style={{ marginBottom: 14 }}>
          <div className="sect-t" style={{ padding: '0 2px 7px' }}>
            {t(g.key)}
          </div>
          <div className="glyph-grid">
            {g.items.map(n => (
              <button
                key={n}
                className={'glyph-cell' + (n === cur ? ' on' : '')}
                onClick={() => {
                  close()
                  onPick(n)
                }}
                aria-label={n}
              >
                <Icon name={n} />
              </button>
            ))}
          </div>
        </div>
      ))}
      <div style={{ height: 4 }} />
    </>
  ))
}
