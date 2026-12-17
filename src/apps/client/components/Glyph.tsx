import Icon from './Icon.tsx'

// A picture that stands for something in the app (the warm-up flame, a medal):
// ForkLift's own icon by default, so it takes the accent or the colour around it and looks the
// same on every phone, or the system's emoji for those who like them (Settings → Look & Home →
// Icons, `S.icons === 'emoji'`). Both are in the page; App.tsx sets data-icons on <html> and the
// stylesheet shows one (index.css .glyph), so nothing re-renders when the choice changes.
//
// `icon` may be null where the emoji is extra (the Wrapped card's 🎉 next to its own icon): with
// ForkLift icons it is then just left out. Decorative either way: what it means is in the text
// beside it, or in `label`.
export default function Glyph({
  icon,
  emoji,
  label,
  className = ''
}: {
  icon?: string | null
  emoji?: string
  label?: string
  className?: string
}) {
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const }
  return (
    <span className={'glyph ' + className} {...a11y}>
      {icon ? <Icon name={icon} /> : null}
      {emoji ? <span className="glyph-e">{emoji}</span> : null}
    </span>
  )
}
