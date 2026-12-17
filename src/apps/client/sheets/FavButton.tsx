import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { isFav, toggleFav } from '../lib/favourites.ts'
import { update, toast } from './shared.ts'

// The star beside an exercise's name: the detail sheet and the sheet a picked exercise opens in
// (adding one mid-workout, #1006), so a favourite can be made right where you meet the exercise.
export function FavButton({ id }: { id: string }) {
  const fav = useStore(s => isFav(s.S, id))
  const flipFav = () => {
    let on = false
    update(s => {
      on = toggleFav(s, id)
    })
    toast(on ? t('Added to favourites') : t('Removed from favourites'))
  }
  return (
    <button
      type="button"
      className={'iconbtn fav-btn' + (fav ? ' on' : '')}
      aria-pressed={fav}
      aria-label={fav ? t('Remove from favourites') : t('Add to favourites')}
      onClick={flipFav}
    >
      <Icon name={fav ? 'starFill' : 'star'} />
    </button>
  )
}
