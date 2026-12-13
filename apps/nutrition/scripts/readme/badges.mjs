// The README buttons (assets/readme/badge-*.svg), in the style of openGym's: black, a 6.5 px corner,
// a grey outline for ways to get the app, lime for support. Inter is embedded so GitHub shows the
// same letters everywhere.   INTER_DIR=/path/with/inter-latin-{400,600}.woff2 node scripts/readme/badges.mjs
import { readFileSync, writeFileSync } from 'node:fs'
const dir = process.env.INTER_DIR || '/root/homelab/hq/assets/fonts'
const font = (w) => readFileSync(`${dir}/inter-latin-${w}.woff2`).toString('base64')
const style = `<style>@font-face{font-family:'Inter';font-weight:500;src:url(data:font/woff2;base64,${font(400)}) format('woff2')}@font-face{font-family:'Inter';font-weight:600;src:url(data:font/woff2;base64,${font(600)}) format('woff2')}</style>`
const icons = {
  download: '<path d="M0,-10 v14 M-6,-1 l6,6 l6,-6 M-9,10 h18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  play: '<path d="M-7,-10 L9,0 L-7,10 z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>',
  phone: '<rect x="-7" y="-11" width="14" height="22" rx="3.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M-2.5,7 h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  server: '<rect x="-10" y="-10" width="20" height="8.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="-10" y="1.5" width="20" height="8.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="-5" cy="-5.75" r="1.5" fill="currentColor"/><circle cx="-5" cy="5.75" r="1.5" fill="currentColor"/>',
  cup: '<path d="M-9,-3 h13 v6 a6,6 0 0 1 -6,6 h-1 a6,6 0 0 1 -6,-6 z M4,-1 h2.5 a3,3 0 0 1 0,6 h-2.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M-5,-11 q2,2 0,4 M-1,-11 q2,2 0,4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  heart: '<path d="M0,9 C-12,1 -10,-9 -4,-9 C-2,-9 -0.6,-7.8 0,-6.5 C0.6,-7.8 2,-9 4,-9 C10,-9 12,1 0,9 z" fill="currentColor"/>',
}
const badges = [
  ['android', 150, 'download', 'Download the', 'Android APK', false],
  ['play', 150, 'play', 'Join the beta on', 'Google Play', false],
  ['testflight', 142, 'phone', 'iPhone beta on', 'TestFlight', false],
  ['selfhost', 150, 'server', 'Run it yourself', 'Self-host', false],
  ['coffee', 166, 'cup', 'Keep openNutrition going', 'Buy me a coffee', true],
  ['kofi', 150, 'heart', 'Support the project on', 'Ko-fi', true],
]
for (const [id, w, icon, small, big, lime] of badges) {
  const c = lime ? '#a3e635' : '#fff', stroke = lime ? '#a3e635' : '#a6a6a6'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="40" viewBox="0 0 ${w} 40" role="img" aria-label="${small} ${big}">${style}<rect x=".5" y=".5" width="${w - 1}" height="39" rx="6.5" fill="#000" stroke="${stroke}"/><g transform="translate(20,20) scale(.95)" style="color:${c}" color="${c}">${icons[icon]}</g><text x="38" y="16" font-family="Inter,sans-serif" font-weight="500" font-size="8.5" fill="#fff">${small}</text><text x="38" y="31" font-family="Inter,sans-serif" font-weight="600" font-size="15" letter-spacing="-.2" fill="#fff">${big}</text></svg>`
  writeFileSync(new URL(`../../assets/readme/badge-${id}.svg`, import.meta.url), svg)
}
console.log('badges written')
