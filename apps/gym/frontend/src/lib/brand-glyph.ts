// Written by scripts/app-icons.mjs from resources/icon.svg: the app icon's picture without its
// background, in the icon's 512 grid. `cut` shapes are drawn in the background colour there, so
// BrandLogo.jsx masks them out of the lime ones.

export interface GlyphShape {
  tag: 'rect' | 'circle' | 'polygon' | 'polyline' | 'line'
  cut: boolean
  [attr: string]: string | boolean
}

/** The picture's box, [x, y, width, height]: the lime shapes without the icon's margin. */
export const BRAND_BOX: [number, number, number, number] = [94, 111, 324, 308]

export const BRAND_GLYPH: GlyphShape[] = [
  { tag: 'polygon', cut: false, points: '102,390 102,318 125,299 161,299 168,327 287,327 287,390' },
  {
    tag: 'polyline',
    cut: false,
    points: '175,327 183,237 274,237 274,327',
    'stroke-width': '16',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  },
  { tag: 'circle', cut: true, cx: '147', cy: '390', r: '38' },
  { tag: 'circle', cut: true, cx: '247', cy: '390', r: '38' },
  { tag: 'circle', cut: false, cx: '147', cy: '390', r: '29' },
  { tag: 'circle', cut: true, cx: '147', cy: '390', r: '10' },
  { tag: 'circle', cut: false, cx: '247', cy: '390', r: '29' },
  { tag: 'circle', cut: true, cx: '247', cy: '390', r: '10' },
  { tag: 'rect', cut: false, x: '287', y: '172', width: '25', height: '226' },
  { tag: 'rect', cut: false, x: '312', y: '185', width: '14', height: '63' },
  { tag: 'rect', cut: false, x: '312', y: '236', width: '101', height: '13' },
  { tag: 'rect', cut: false, x: '94', y: '156', width: '324', height: '16' },
  { tag: 'rect', cut: false, x: '116', y: '111', width: '32', height: '106' },
  { tag: 'rect', cut: false, x: '152', y: '128', width: '20', height: '74' },
  { tag: 'rect', cut: false, x: '341', y: '128', width: '20', height: '74' },
  { tag: 'rect', cut: false, x: '364', y: '111', width: '32', height: '106' }
]
