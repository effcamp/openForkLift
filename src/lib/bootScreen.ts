// The boot screen: the kiwi putting itself together while the app starts, then its seeds going
// round in a slow wave until the first real screen can draw (openGym does the same with its
// dumbbell). Plain markup and CSS, no script, so it paints with the HTML before anything loads:
// the server's pages inline it (app/layout.tsx), the phone app's own first screen links it
// (mobile/shell, whose CSP allows no inline style). Same dark ground as the native launch screen,
// so launch screen → shell → server page reads as one picture. lib/client/boot.ts takes it away.
//
// The shapes are the ones in components/Logo.tsx.

const SEEDS: [number, number, number][] = Array.from({ length: 12 }, (_, i) => {
  const t = (i / 12) * Math.PI * 2
  const x = 158 * Math.cos(t)
  const y = 222 * Math.sin(t)
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(((Math.atan2(-x, y) * 180) / Math.PI) * 10) / 10]
})

/** How long the logo takes to build, and one turn of the seed wave (lib/client/boot.ts waits for these). */
export const BOOT_BUILT_MS = 900
export const BOOT_WAVE_DELAY_MS = 950
export const BOOT_WAVE_MS = 1800

const seed = 'M0-36C15-12 21 6 21 15a21 21 0 1 1-42 0C-21 6-15-12 0-36Z'

export const BOOT_MARKUP =
  '<div id="boot" aria-hidden="true">' +
  '<svg viewBox="0 0 1024 1024">' +
  '<defs><mask id="boot-m" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800">' +
  '<rect x="-400" y="-400" width="800" height="800" fill="#fff"/><ellipse cx="72" rx="275" ry="341" fill="#000"/></mask></defs>' +
  '<g transform="translate(512 512) rotate(-42)" fill="#a3e635"><g class="bk">' +
  '<g class="ring"><circle r="345" mask="url(#boot-m)"/></g>' +
  '<g transform="translate(72 0)"><g class="core"><ellipse rx="60" ry="130"/></g>' +
  SEEDS.map(([x, y, r], i) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(1.15)"><path class="s s${i}" d="${seed}"/></g>`).join('') +
  '</g></g></g></svg><p id="boot-text" role="status"></p></div>'

const spring = 'cubic-bezier(.3,.7,.4,1.35)'

export const BOOT_CSS =
  '#boot{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;background:#0c0e12;transition:opacity .22s ease-out}' +
  '#boot.out{opacity:0;pointer-events:none}' +
  '#boot[hidden]{display:none}' +
  '#boot svg{width:132px;height:132px;overflow:visible}' +
  '#boot .ring,#boot .core,#boot .s,#boot .bk{transform-box:fill-box;transform-origin:center}' +
  `#boot .ring{animation:boot-ring .55s ${spring} both}` +
  `#boot .core{animation:boot-core .35s ${spring} .3s both}` +
  `#boot .s{animation:boot-seed .28s ${spring} both,boot-wave ${BOOT_WAVE_MS}ms ease-in-out infinite}` +
  SEEDS.map((_, i) => `#boot .s${i}{animation-delay:${400 + i * 40}ms,${BOOT_WAVE_DELAY_MS + i * (BOOT_WAVE_MS / 12)}ms}`).join('') +
  `#boot .bk{animation:boot-float ${BOOT_WAVE_MS}ms ease-in-out ${BOOT_WAVE_DELAY_MS}ms infinite}` +
  '#boot p{margin:0;min-height:1.4em;max-width:300px;padding:0 24px;text-align:center;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:rgba(235,235,245,.6)}' +
  `@keyframes boot-ring{from{transform:scale(.35) rotate(-140deg);opacity:0}}` +
  '@keyframes boot-core{from{transform:scaleY(0);opacity:0}}' +
  '@keyframes boot-seed{from{transform:scale(0)}}' +
  '@keyframes boot-wave{0%,30%,100%{transform:none}12%{transform:scale(1.35)}}' +
  '@keyframes boot-float{50%{transform:translateY(-14px) rotate(4deg)}}' +
  // Reduce motion (the phone's switch, or the app's own: .reduce-motion): no building, the kiwi breathes
  '@media (prefers-reduced-motion:reduce){#boot .ring,#boot .core,#boot .s,#boot .bk{animation:none}#boot svg{animation:boot-breathe 1.6s ease-in-out infinite}}' +
  '.reduce-motion #boot .ring,.reduce-motion #boot .core,.reduce-motion #boot .s,.reduce-motion #boot .bk{animation:none}' +
  '.reduce-motion #boot svg{animation:boot-breathe 1.6s ease-in-out infinite}' +
  '@keyframes boot-breathe{50%{opacity:.55}}'
