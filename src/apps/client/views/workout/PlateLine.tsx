import Icon from '../../components/Icon.tsx'
import { plateLineAt, type Loading } from './plates.ts'

/** Which plates make a row's weight, and what to change on the bar for it (plates.ts). */
export function PlateLine({ loading, at }: { loading: Loading; at: string }) {
  const line = plateLineAt(loading, at)
  if (!line) return null
  return (
    <div className="plateline">
      <Icon name="plate" />
      <span>
        {line.text}
        {line.short && (
          <>
            {' '}
            · <span className="short">{line.short}</span>
          </>
        )}
      </span>
      {line.moves.length > 0 && <span className="moves">{line.moves.join(' ')}</span>}
    </div>
  )
}
