#!/usr/bin/env python3
"""openNutrition brand guidelines: the handbook as print HTML (A4 portrait, Inter, the same document
style as openGym's brand guidelines). render-book.mjs prints it to
website/brand/kit/opennutrition-brand-guidelines.pdf.

  INTER_DIR=/path/with/inter-latin-{400,600,700}.woff2 python3 scripts/brand/book.py <kit-dir> > book.html
  python3 scripts/brand/book.py --construction      # the two construction drawings, for website/brand.html

Every number in the construction chapter is computed below from the geometry in assets/logo/build.mjs.
If the logo changes, change GEO here to match and both the PDF and the drawings follow.
"""
import base64, math, os, re, sys

ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
KIT = ARGS[0] if ARGS else os.path.join(ROOT, 'website', 'brand', 'kit')
INTER = os.environ.get('INTER_DIR', '')
VERSION, DATE, DATE_SHORT = '1.0', '15 November 2026', '15 Nov 2026'
GREEN, INK, LIGHT, MONO, ONL_SHAPE, ONL = '#a3e635', '#0c0e12', '#eef1f6', '#f2f2f7', '#65a30d', '#4d7c0f'

# ---- the logo geometry, as in assets/logo/build.mjs (units: 1/1024 of the tile)
GEO = dict(tile=1024, r=345, cut_cx=72, cut_rx=275, cut_ry=341, core_rx=60, core_ry=130, ring_rx=158, ring_ry=222,
           seeds=12, seed_scale=1.15, seed_len=72, seed_w=42, turn=42, maskable=0.78,
           wm_w=3000, wm_h=1024, wm_scale=0.78, wm_tx=40, wm_ty=112, wm_text_x=900, wm_base=610, wm_size=300, wm_ls=-9, wm_weight=800)
SEED_D = 'M0-36C15-12 21 6 21 15a21 21 0 1 1-42 0C-21 6-15-12 0-36Z'

def derive(g=GEO):
    """Every measurement the handbook prints, worked out from GEO."""
    d = 2 * g['r']
    m = {'d': d, 'd_tile': d / g['tile'], 'margin': (g['tile'] - d) / 2}
    m['margin_tile'] = m['margin'] / g['tile']; m['margin_d'] = m['margin'] / d
    m['cut_w'], m['cut_h'] = 2 * g['cut_rx'], 2 * g['cut_ry']
    m['skin'] = g['r'] - (g['cut_rx'] - g['cut_cx'])                      # thickest point, at the back
    # where circle and cut ellipse meet: x^2 + y^2 = r^2 and (x - cx)^2 / rx^2 + y^2 / ry^2 = 1 (bisection)
    f = lambda x: (x - g['cut_cx']) ** 2 / g['cut_rx'] ** 2 + (g['r'] ** 2 - x * x) / g['cut_ry'] ** 2 - 1
    lo, hi = -g['r'], g['r']
    for _ in range(80):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if f(lo) * f(mid) > 0 else (lo, mid)
    m['tip_x'] = lo; m['tip_y'] = math.sqrt(g['r'] ** 2 - lo * lo)
    m['tip_deg'] = math.degrees(math.atan2(m['tip_y'], m['tip_x']))       # either side of the facing direction
    m['skin_arc'] = 360 - 2 * m['tip_deg']
    m['core_w'], m['core_h'] = 2 * g['core_rx'], 2 * g['core_ry']
    m['ring_w'], m['ring_h'] = 2 * g['ring_rx'], 2 * g['ring_ry']
    m['seed_len'], m['seed_w'] = g['seed_len'] * g['seed_scale'], g['seed_w'] * g['seed_scale']
    half = m['seed_len'] / 2
    m['gap_core_side'] = g['ring_rx'] - half - g['core_rx']; m['gap_core_top'] = g['ring_ry'] - half - g['core_ry']
    m['gap_cut_back'] = g['cut_rx'] - g['ring_rx'] - half; m['gap_cut_top'] = g['cut_ry'] - g['ring_ry'] - half
    m['mask_d'] = d * g['maskable']; m['mask_tile'] = m['mask_d'] / g['tile']
    m['mask_margin'] = (g['tile'] - m['mask_d']) / 2; m['mask_margin_tile'] = m['mask_margin'] / g['tile']
    # lime area: skin (circle minus the part of the cut inside it, by sampling), core, twelve seeds
    step, n, inside = 1.0, 0, 0
    k = int(d / step)
    for i in range(k):
        y = -g['r'] + (i + .5) * step
        for j in range(k):
            x = -g['r'] + (j + .5) * step
            if x * x + y * y <= g['r'] ** 2:
                n += 1
                if (x - g['cut_cx']) ** 2 / g['cut_rx'] ** 2 + y * y / g['cut_ry'] ** 2 <= 1: inside += 1
    disc = math.pi * g['r'] ** 2
    bez = lambda p, q, r, s: [tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * e for a, b, c, e in zip(p, q, r, s)) for t in [i / 40 for i in range(41)]]
    poly = bez((0, -36), (15, -12), (21, 6), (21, 15)) + [(21 * math.cos(a), 15 + 21 * math.sin(a)) for a in [i * math.pi / 60 for i in range(1, 60)]] + bez((-21, 15), (-21, 6), (-15, -12), (0, -36))
    seed = abs(sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))) / 2 * g['seed_scale'] ** 2
    lime = disc * (1 - inside / n) + math.pi * g['core_rx'] * g['core_ry'] + g['seeds'] * seed
    m['lime_tile'] = lime / g['tile'] ** 2; m['lime_disc'] = lime / disc
    # wordmark file
    s = g['wm_scale']
    m['wm_d'] = d * s; m['wm_cx'] = g['wm_tx'] + g['tile'] / 2 * s; m['wm_cy'] = g['wm_ty'] + g['tile'] / 2 * s
    m['wm_gap'] = g['wm_text_x'] - (m['wm_cx'] + g['r'] * s)
    m['wm_d_type'] = m['wm_d'] / g['wm_size']; m['wm_gap_type'] = m['wm_gap'] / g['wm_size']
    m['wm_rise'] = g['wm_base'] - m['wm_cy']; m['wm_rise_type'] = m['wm_rise'] / g['wm_size']; m['wm_ls_em'] = g['wm_ls'] / g['wm_size']
    return m

M = derive()
n0 = lambda v: f'{v:.0f}'
n1 = lambda v: f'{v:.1f}'.rstrip('0').rstrip('.')
pc = lambda v: f'{v * 100:.1f} %'

def contrast(a, b):
    def lum(h):
        c = [int(h.lstrip('#')[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        c = [v / 12.92 if v <= .03928 else ((v + .055) / 1.055) ** 2.4 for v in c]
        return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]
    hi, lo = sorted([lum(a), lum(b)], reverse=True)
    return f'{(hi + .05) / (lo + .05):.1f} : 1'

# ---- the two construction drawings (also pasted into website/brand.html)
def kiwi(fill, mask_id, opacity=1):
    g = GEO
    seeds = ''
    for i in range(g['seeds']):
        t = i / g['seeds'] * math.pi * 2
        x, y = g['ring_rx'] * math.cos(t), g['ring_ry'] * math.sin(t)
        seeds += f'<path transform="translate({n1(x)} {n1(y)}) rotate({n1(math.degrees(math.atan2(-x, y)))}) scale({g["seed_scale"]})" d="{SEED_D}"/>'
    face = f'<ellipse cx="{g["cut_cx"]}" rx="{g["cut_rx"]}" ry="{g["cut_ry"]}"/>'
    return (f'<defs><mask id="{mask_id}" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800"><rect x="-400" y="-400" width="800" height="800" fill="#fff"/><g fill="#000">{face}</g></mask></defs>',
            f'<g fill="{fill}" opacity="{opacity}"><circle r="{g["r"]}" mask="url(#{mask_id})"/><g transform="translate({g["cut_cx"]} 0)"><ellipse rx="{g["core_rx"]}" ry="{g["core_ry"]}"/>{seeds}</g></g>')

def hdim(x1, x2, y, label, ly, size):
    return f'<path d="M{x1} {y}H{x2}M{x1} {y - 10}v20M{x2} {y - 10}v20"/>', f'<text x="{(x1 + x2) / 2}" y="{ly}" text-anchor="middle" font-size="{size}">{label}</text>'

def construction_flat(font='system-ui,sans-serif'):
    g = GEO; cx = g['cut_cx']
    defs, ghost = kiwi(GREEN, 'kc1', .32)
    lines, labels = [], []
    for a, b, y, lab, ly in ((-g['r'], g['r'], -405, n0(M['d']), -420), (-g['r'], cx - g['cut_rx'], 400, n0(M['skin']), 444), (cx - g['cut_rx'], cx + g['cut_rx'], 400, n0(M['cut_w']), 444)):
        l, t = hdim(a, b, y, lab, ly, 34); lines.append(l); labels.append(t)
    lines.append(f'<path d="M0 -372H{cx}"/>')
    labels.append(f'<text x="{cx + 12}" y="-361" font-size="34">{cx}</text>')
    lines.append(f'<path d="M405 {-g["cut_ry"]}V{g["cut_ry"]}M395 {-g["cut_ry"]}h20M395 {g["cut_ry"]}h20"/>')
    labels.append(f'<text x="418" y="12" font-size="34">{n0(M["cut_h"])}</text>')
    tags = [('A', -g['r'] * math.cos(math.pi / 4), -g['r'] * math.sin(math.pi / 4)),
            ('B', cx + g['cut_rx'] * math.cos(math.radians(220)), g['cut_ry'] * math.sin(math.radians(220))),
            ('C', cx, -g['core_ry']),
            ('D', cx + g['ring_rx'] * math.cos(math.radians(-45)), g['ring_ry'] * math.sin(math.radians(-45))),
            ('E', cx + g['ring_rx'] + M['seed_len'] / 2 + 36, 0)]
    tag = ''.join(f'<circle cx="{n1(x)}" cy="{n1(y)}" r="21" fill="{INK}" stroke="#c9ced8" stroke-width="2"/><text x="{n1(x)}" y="{n1(y + 8.5)}" text-anchor="middle" font-size="24" font-weight="700" fill="#eef1f6">{t}</text>' for t, x, y in tags)
    return f'''<svg viewBox="-470 -492 960 1007" role="img" aria-label="The kiwi before the turn, with its guide lines: skin circle, cut ellipse, core, seed ring and their measurements">{defs}{ghost}
<g fill="none" stroke="#8b919c" stroke-width="1.6" stroke-dasharray="14 8 3 8"><path d="M-385 0H385M0 -385V385M{cx} -360V360"/></g>
<g fill="none" stroke="#dfe3ea" stroke-width="2"><circle r="{g['r']}"/><ellipse cx="{cx}" rx="{g['cut_rx']}" ry="{g['cut_ry']}"/><ellipse cx="{cx}" rx="{g['core_rx']}" ry="{g['core_ry']}"/><ellipse cx="{cx}" rx="{g['ring_rx']}" ry="{g['ring_ry']}" stroke-dasharray="6 7"/></g>
<g fill="none" stroke="#8b919c" stroke-width="2">{''.join(lines)}</g>
<g fill="#c9ced8" font-family="{font}">{''.join(labels)}</g><g font-family="{font}">{tag}</g></svg>'''

def construction_tile(font='system-ui,sans-serif'):
    g = GEO; t = g['tile'] / 2; a = math.radians(g['turn'])
    defs, mark = kiwi(GREEN, 'kc2')
    lines, labels = [], []
    for x1, x2, lab in ((-t, -g['r'], n0(M['margin'])), (-g['r'], g['r'], n0(M['d'])), (g['r'], t, n0(M['margin']))):
        l, tx = hdim(x1, x2, 548, lab, 594, 40); lines.append(l); labels.append(tx)
    ax, ay = 470 * math.cos(a), -470 * math.sin(a)
    rx, ry = 400 * math.cos(a), -400 * math.sin(a)
    lx, ly = 448 * math.cos(a / 2), -448 * math.sin(a / 2)
    return f'''<svg viewBox="-560 -560 1120 1175" role="img" aria-label="The finished mark on its 1024 unit tile, turned {g['turn']} degrees so the cut face looks up and to the right">{defs}
<rect x="{-t}" y="{-t}" width="{g['tile']}" height="{g['tile']}" fill="none" stroke="#8b919c" stroke-width="2"/>
<g transform="rotate({-g['turn']})">{mark}</g>
<path d="M0 0L{n1(ax)} {n1(ay)}M0 0H470" fill="none" stroke="{INK}" stroke-width="7" opacity=".55"/>
<g fill="none" stroke="#eef1f6" stroke-width="2.5"><path d="M0 0H470" stroke-dasharray="10 9"/><path d="M0 0L{n1(ax)} {n1(ay)}"/><path d="M400 0A400 400 0 0 0 {n1(rx)} {n1(ry)}"/></g>
<g fill="none" stroke="#8b919c" stroke-width="2">{''.join(lines)}</g>
<g fill="#c9ced8" font-family="{font}">{''.join(labels)}<text x="{n1(lx)}" y="{n1(ly + 14)}" text-anchor="middle" font-size="40" font-weight="700" fill="#eef1f6">{g['turn']}°</text></g></svg>'''

if '--construction' in sys.argv:
    print(construction_flat()); print(construction_tile()); sys.exit(0)
if '--numbers' in sys.argv:
    for k, v in M.items(): print(f'{k:18} {v:.4f}')
    sys.exit(0)

# ---- helpers for the book
def fonts():
    out = []
    for w in (400, 600, 700):
        f = os.path.join(INTER, f'inter-latin-{w}.woff2')
        if INTER and os.path.exists(f):
            out.append(f'@font-face{{font-family:Inter;font-weight:{w};src:url(data:font/woff2;base64,{base64.b64encode(open(f, "rb").read()).decode()}) format("woff2")}}')
    if not out: sys.stderr.write('book.py: Inter not found (set INTER_DIR), the system sans is used instead\n')
    return '\n'.join(out)

_n = [0]
def svg(name, extra=''):
    """A kit SVG inline. Each copy gets its own mask id, so many marks can share one document."""
    _n[0] += 1
    s = open(os.path.join(KIT, name)).read().replace('id="k"', f'id="k{_n[0]}"').replace('url(#k)', f'url(#k{_n[0]})')
    return re.sub(r'width="[^"]*"\s*height="[^"]*"', f'width="100%" {extra}', s, count=1)
def mark(c='', w='100%'):
    s = svg('logo/opennutrition-mark.svg', 'style="display:block"')
    return f'<div style="width:{w}">{s.replace(GREEN, c) if c else s}</div>'
def tile(name, w, round_=False):
    return f'<div style="width:{w};border-radius:{"50%" if round_ else "23%"};overflow:hidden;line-height:0">{svg("icons/" + name, "style=display:block")}</div>'
def img(path, style=''):
    return f'<img src="{path}" style="display:block;{style}">'
def data(path, mime='image/png'):
    return f'data:{mime};base64,' + base64.b64encode(open(os.path.join(ROOT, path), 'rb').read()).decode()
WORD_DARK, WORD_LIGHT = 'logo/opennutrition-wordmark-dark.png', 'logo/opennutrition-wordmark-light.png'

CSS = fonts() + f'''
@page {{ size: A4; margin: 18mm 16mm 18mm;
  @top-left {{ content: "openNutrition brand guidelines"; font: 600 7pt/1 Inter, sans-serif; color: #9aa0ad; letter-spacing: .02em; }}
  @top-right {{ content: "Version {VERSION} · {DATE}"; font: 7pt/1 Inter, sans-serif; color: #9aa0ad; }}
  @bottom-left {{ content: "opennutrition.ch/brand"; font: 7pt/1 Inter, sans-serif; color: #9aa0ad; }}
  @bottom-right {{ content: "Page " counter(page) " of " counter(pages); font: 7pt/1 Inter, sans-serif; color: #9aa0ad; }} }}
@page cover {{ size: A4; margin: 0; @top-left {{ content: none }} @top-right {{ content: none }} @bottom-left {{ content: none }} @bottom-right {{ content: none }} }}
@page chapter {{ size: A4; margin: 0; @top-left {{ content: none }} @top-right {{ content: none }} @bottom-left {{ content: none }} @bottom-right {{ content: none }} }}
:root {{ --ink:#15171c; --ink-2:#3b404b; --muted:#6b7180; --faint:#9aa0ad; --rule:#e3e6ec; --rule-soft:#eff1f5; --tint:#f6f7f9; --lime:{GREEN}; --lime-ink:{ONL}; }}
* {{ box-sizing: border-box; }}
html {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
body {{ margin: 0; color: var(--ink); font: 9.2pt/1.55 Inter, sans-serif; font-variant-numeric: tabular-nums; }}
.cover {{ page: cover; width: 100vw; height: 100vh; background: {INK}; color: {LIGHT}; position: relative; overflow: hidden; break-after: page; }}
.chap {{ page: chapter; width: 100vw; height: 100vh; background: {INK}; color: {LIGHT}; position: relative; overflow: hidden; break-before: page; break-after: page; }}
.page {{ break-before: page; }}
.flow {{ margin-bottom: 16pt; }}
.sec {{ break-after: avoid; }} .lead {{ break-after: avoid; }} h3 {{ break-after: avoid; }}
table {{ break-inside: auto; }} tr {{ break-inside: avoid; }}
.keep {{ break-inside: avoid; }}
h1 {{ font-size: 26pt; line-height: 1.08; letter-spacing: -.03em; margin: 0 0 6pt; font-weight: 700; }}
h2 {{ font-size: 15pt; letter-spacing: -.02em; margin: 0 0 4pt; font-weight: 700; line-height: 1.2; }}
h3 {{ font-size: 10pt; margin: 14pt 0 4pt; font-weight: 700; }}
p {{ margin: 0 0 6pt; max-width: 150mm; }}
.lead {{ font-size: 11pt; color: var(--ink-2); line-height: 1.5; margin-bottom: 10pt; }}
.sec {{ display: flex; align-items: baseline; gap: 8pt; border-bottom: 1.5px solid var(--ink); padding-bottom: 5pt; margin: 0 0 12pt; }}
.sec .n {{ font-size: 8pt; font-weight: 700; color: var(--lime-ink); letter-spacing: .08em; }}
.sec + .lead {{ margin-top: -4pt; }}
.muted {{ color: var(--muted); }} .small {{ font-size: 7.6pt; }}
table {{ width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; }}
th {{ text-align: left; font-size: 6.6pt; letter-spacing: .08em; text-transform: uppercase; color: var(--faint); font-weight: 700; padding: 3pt 8pt 3pt 0; border-bottom: 1px solid var(--rule); }}
td {{ padding: 4pt 8pt 4pt 0; border-bottom: 1px solid var(--rule-soft); vertical-align: top; }}
td b {{ font-weight: 600; }}
td.k {{ width: 7mm; color: var(--lime-ink); font-weight: 700; }}
.grid2 {{ display: grid; grid-template-columns: 1fr 1fr; gap: 10pt 14pt; }}
.grid3 {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 8pt; }}
.grid4 {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 7pt; }}
.panel {{ border-radius: 4pt; display: flex; align-items: center; justify-content: center; padding: 12pt; }}
.cap {{ font-size: 7.4pt; color: var(--muted); margin-top: 3pt; line-height: 1.35; }}
.cap b {{ color: var(--ink); font-weight: 600; }}
.sw {{ border-radius: 4pt; height: 30mm; padding: 6pt 8pt; display: flex; flex-direction: column; justify-content: flex-end; font-size: 7.4pt; line-height: 1.35; }}
.sw b {{ font-size: 9.5pt; }}
.no {{ position: relative; overflow: hidden; }}
.no::after {{ content: ""; position: absolute; inset: 0; background: linear-gradient(to top right, transparent calc(50% - .5pt), #c2253c calc(50% - .5pt), #c2253c calc(50% + .5pt), transparent calc(50% + .5pt)); }}
.ok {{ font-size: 7pt; font-weight: 700; color: var(--lime-ink); }} .bad {{ font-size: 7pt; font-weight: 700; color: #c2253c; }}
.toc td {{ font-size: 10pt; padding: 5pt 8pt 5pt 0; }} .toc td.n {{ width: 12mm; color: var(--lime-ink); font-weight: 700; }}
.callout {{ background: var(--tint); border-left: 2.5pt solid var(--lime); padding: 7pt 10pt; margin: 8pt 0 12pt; font-size: 8.6pt; }}
.chip {{ display: inline-block; background: var(--tint); padding: 1.5pt 6pt; border-radius: 99px; margin: 0 3pt 3pt 0; font-size: 8pt; }}
.shot {{ width: 100%; border-radius: 5pt; border: .5pt solid var(--rule); }}
'''

P = []
def add(h): P.append(h)
def section(n, title, lead='', new=False, keep=False):
    add(f'<div class="flow{" page" if new else ""}{" keep" if keep else ""}"><div class="sec"><span class="n">{n}</span><h2>{title}</h2></div>' + (f'<p class="lead">{lead}</p>' if lead else ''))
def end(): add('</div>')
def chapter(n, title, line):
    add(f'''<section class="chap"><div style="position:absolute;inset:0;background:radial-gradient(circle at 80% 22%,rgba(163,230,53,.16),rgba(163,230,53,0) 42%)"></div>
<div style="position:absolute;left:18mm;right:18mm;bottom:28mm"><p style="color:{GREEN};font-weight:700;font-size:11pt;letter-spacing:.06em;margin:0 0 8pt">{n}</p>
<p style="font-size:44pt;font-weight:700;letter-spacing:-.04em;line-height:1;margin:0 0 10pt;max-width:none">{title}</p>
<p style="font-size:12pt;color:#b7bcc6;max-width:120mm;margin:0">{line}</p></div>
<div style="position:absolute;right:13mm;top:14mm;width:34mm;opacity:.95">{mark()}</div></section>''')

# ---- cover
add(f'''<section class="cover"><div style="position:absolute;inset:0;background:radial-gradient(circle at 76% 44%,rgba(163,230,53,.2),rgba(163,230,53,0) 30%)"></div>
<div style="position:absolute;left:14mm;top:16mm;width:74mm">{img(WORD_DARK, 'width:100%')}</div>
<div style="position:absolute;right:-36mm;top:44mm;width:172mm">{mark()}</div>
<div style="position:absolute;left:18mm;right:18mm;bottom:26mm">
<p style="color:{GREEN};font-weight:700;letter-spacing:.12em;font-size:8pt;text-transform:uppercase;margin:0 0 8pt">Brand guidelines</p>
<p style="font-size:46pt;font-weight:700;letter-spacing:-.04em;line-height:.98;margin:0 0 12pt;max-width:none">Eat like<br>you <span style="color:{GREEN}">train.</span></p>
<p style="font-size:9pt;color:#9aa0ad;margin:0">Version {VERSION} · {DATE} · opennutrition.ch/brand</p></div></section>''')

# ---- document info + contents
add(f'''<div><div class="sec"><span class="n">00</span><h2>About this document</h2></div>
<p class="lead">This handbook describes how openNutrition looks and sounds: the kiwi logo and how it is drawn, the colours it shares with openGym, the type, the app icon and the voice. It is the reference for everyone who builds, writes about or contributes to openNutrition.</p>
<div class="grid2"><div><table>
<tr><th colspan="2">Document</th></tr>
<tr><td class="muted">Title</td><td><b>openNutrition brand guidelines</b></td></tr>
<tr><td class="muted">Version</td><td>{VERSION}</td></tr><tr><td class="muted">Date</td><td>{DATE}</td></tr>
<tr><td class="muted">Owner</td><td>Duarte Santos, openNutrition maintainer</td></tr>
<tr><td class="muted">Applies to</td><td>The web app, the iPhone app in preparation, the website and documents</td></tr>
<tr><td class="muted">Product status</td><td>Private beta. Not released, no store app.</td></tr>
<tr><td class="muted">Downloads</td><td>opennutrition.ch/brand</td></tr></table></div>
<div><table><tr><th>Version</th><th>Date</th><th>Change</th></tr>
<tr><td>1.0</td><td>{DATE_SHORT}</td><td>First edition: the kiwi mark and its construction, the colours shared with openGym, type, voice.</td></tr></table>
<div class="callout"><b>The one rule.</b> Use the official files from opennutrition.ch/brand. Never redraw, recolour, turn or mirror the logo.</div></div></div>
<h3 style="margin-top:16pt">Contents</h3>
<table class="toc">
<tr><td class="n">01</td><td>Brand foundations</td><td class="muted">Mission, promise, audience, where it stands</td></tr>
<tr><td class="n">02</td><td>Logo</td><td class="muted">Construction, proportions, clear space, sizes, versions, misuse</td></tr>
<tr><td class="n">03</td><td>Colour</td><td class="muted">Palette, contrast, where the lime goes</td></tr>
<tr><td class="n">04</td><td>Typography</td><td class="muted">Wordmark, interface type, scale, numbers</td></tr>
<tr><td class="n">05</td><td>Icons and platform marks</td><td class="muted">App icon, its four versions, where each is used</td></tr>
<tr><td class="n">06</td><td>Design principles</td><td class="muted">The rules the app keeps, interface, website</td></tr>
<tr><td class="n">07</td><td>Imagery</td><td class="muted">Screenshots, and what does not exist yet</td></tr>
<tr><td class="n">08</td><td>Voice and tone</td><td class="muted">How openNutrition writes, in six languages</td></tr>
<tr><td class="n">09</td><td>Applications</td><td class="muted">Where the brand appears today</td></tr>
<tr><td class="n">10</td><td>Using the brand</td><td class="muted">Permissions, licences, files, contact</td></tr></table></div>''')

# ---- 01 foundations
chapter('01', 'Brand foundations', 'What openNutrition is for, and why it looks like openGym\'s sister.')
section('01.1', 'Mission and promise', 'A food, supplement and body-weight tracker that runs on your own server. Made for people who already write down their sets.')
add('''<div class="grid2"><div><h3>Mission</h3><p>openGym tracks training. What you lift depends a lot on what you eat. openNutrition is the kitchen side of openGym: it helps people who train to log food quickly and to get targets that follow what they really burn.</p>
<h3>Promise</h3><p>Your server. Your data. There is no openNutrition cloud. The diary lives in the user's own database. No ads, no tracking, no subscription, and no paid API key needed for anything.</p>
<h3>Positioning</h3><p>Same look as openGym, separate app. Both stay fully usable alone. openNutrition is not a diet coach, not a medical product and not an advertising product.</p></div>
<div><h3>Audience</h3><table><tr><th>Who</th><th>What they want</th></tr>
<tr><td><b>People who train</b></td><td>Logging in seconds, targets in g per kg, their lifts next to the diet.</td></tr>
<tr><td><b>People who take their numbers seriously</b></td><td>Every formula shown with their own values. Vitamins and minerals without guessing.</td></tr>
<tr><td><b>Self-hosters and privacy-minded people</b></td><td>One Docker Compose file, nothing that phones home, export and import.</td></tr>
<tr><td><b>openGym users</b></td><td>The two apps talking about the same person.</td></tr></table></div></div>''')
add(f'''<h3>The idea in the logo</h3><div class="grid3">
<div class="panel" style="background:{INK};color:{LIGHT};flex-direction:column;align-items:flex-start;justify-content:flex-end;height:34mm"><b style="font-size:13pt;color:{GREEN}">Food, not a diet</b><span class="small" style="color:#b7bcc6">A piece of fruit. No scale, no flame, no measuring tape.</span></div>
<div class="panel" style="background:{GREEN};color:{INK};flex-direction:column;align-items:flex-start;justify-content:flex-end;height:34mm"><b style="font-size:13pt">Looking up</b><span class="small">It is turned {GEO['turn']} degrees, up and to the right. Optimistic, not strict.</span></div>
<div class="panel" style="background:{LIGHT};color:#12151b;flex-direction:column;align-items:flex-start;justify-content:flex-end;height:34mm"><b style="font-size:13pt">Family</b><span class="small">The same lime on the same ground as openGym's barbell.</span></div></div>
<h3>Personality</h3><table><tr><th>openNutrition is</th><th>openNutrition is not</th></tr>
<tr><td>A friend who happens to know nutrition: plain, human, a little funny</td><td>A diet coach, a hype machine, a medical authority</td></tr>
<tr><td>Honest about its numbers: unknown stays unknown</td><td>A black box that invents a value to look complete</td></tr>
<tr><td>Kind: nobody is shamed for a pizza or a missed day</td><td>A streak counter that punishes</td></tr></table>''')
end()
section('01.2', 'Where it stands', 'The brand describes a product in private beta. Say so, and do not promise more than this table.', keep=True)
add('''<table class="keep"><tr><th style="width:28%">Topic</th><th>Status on 15 November 2026</th></tr>
<tr><td><b>Version</b></td><td>0.1, private beta. In daily use by its author, not released.</td></tr>
<tr><td><b>Code</b></td><td>AGPL-3.0-or-later. The repository is private for now and has no opening date.</td></tr>
<tr><td><b>Apps</b></td><td>A web app that installs from the browser to the home screen. No store apps. An iPhone app is in preparation.</td></tr>
<tr><td><b>Hosting</b></td><td>Self-hosted only. There is no hosted service.</td></tr>
<tr><td><b>Languages</b></td><td>Six: English, German, French, Italian, Spanish and Portuguese.</td></tr>
<tr><td><b>Name</b></td><td>openNutrition, at opennutrition.ch. An unrelated open dataset project has a similar name; the two have nothing to do with each other.</td></tr>
<tr><td><b>Website</b></td><td>opennutrition.ch, not indexed by search engines during the beta.</td></tr></table>''')
end()

# ---- 02 logo
chapter('02', 'Logo', 'A kiwi cut in half, and the word openNutrition.')
section('02.1', 'The logo', 'The logo is a kiwi cut in half that looks up and to the right. The skin is a lime crescent. The cut face is the dark ground showing through, with a core and twelve seeds.')
add(f'''<div class="panel keep" style="background:{INK};height:66mm;margin-bottom:8pt;padding:0"><div style="width:128mm">{img(WORD_DARK, 'width:100%')}</div></div>
<div class="grid2"><div><h3>The mark</h3><p>The kiwi alone. It is used wherever there is no room for the word: app icons, favicons, avatars and notifications. The mark and the app icon come from one drawing, so they never drift apart.</p></div>
<div><h3>The wordmark</h3><p>The mark next to the name: <b>open</b> in the text colour of the background and <b style="color:{ONL}">Nutrition</b> in lime. The spelling is always <b>openNutrition</b>: lower-case o, capital N, one word, also at the start of a sentence.</p></div></div>
<div class="callout"><b>Use the files.</b> Do not redraw the kiwi, however tempting a fruit may be.</div>''')
end()
section('02.2', 'Construction', f'One drawing produces every file. It is made in a {GEO["tile"]} unit square from the numbers on this page and nothing else, first with the cut face looking right, then turned {GEO["turn"]} degrees. One unit is 1/{GEO["tile"]} of the icon tile.', new=True)
add(f'''<div class="keep"><div class="grid2" style="gap:8pt">
<div><div class="panel" style="background:{INK};padding:6pt">{construction_flat('Inter,sans-serif').replace('<svg ', '<svg width="88%" ')}</div><p class="cap"><b>Before the turn.</b> Guide lines on the mark. Letters refer to the table.</p></div>
<div><div class="panel" style="background:{INK};padding:6pt">{construction_tile('Inter,sans-serif').replace('<svg ', '<svg width="88%" ')}</div><p class="cap"><b>On the tile, turned {GEO['turn']}°.</b> The square is the {GEO['tile']} unit icon tile.</p></div></div>
<p class="small muted" style="max-width:none">Source of truth: assets/logo/build.mjs in the repository. This page is computed from the same numbers.</p>
<table><tr><th></th><th style="width:15%">Element</th><th style="width:25%">Measure (units)</th><th style="width:17%">Of the diameter</th><th>Notes</th></tr>
<tr><td class="k">A</td><td><b>Skin</b></td><td>Circle, radius {GEO['r']}, diameter {n0(M['d'])}</td><td>100 %</td><td>Centred on the tile</td></tr>
<tr><td class="k">B</td><td><b>Cut</b></td><td>Ellipse {n0(M['cut_w'])} × {n0(M['cut_h'])}</td><td>{pc(M['cut_w'] / M['d'])} × {pc(M['cut_h'] / M['d'])}</td><td>Centre {GEO['cut_cx']} units ({pc(GEO['cut_cx'] / M['d'])}) towards the face. Taken out of the circle; the ground shows through.</td></tr>
<tr><td class="k"></td><td><b>Crescent</b></td><td>{n0(M['skin'])} at its thickest</td><td>{pc(M['skin'] / M['d'])}</td><td>{GEO['r']} - ({GEO['cut_rx']} - {GEO['cut_cx']}). It runs out to nothing at two tips, {n1(M['tip_deg'])}° either side of the facing direction, so the skin covers {n1(M['skin_arc'])}° of the circle.</td></tr>
<tr><td class="k">C</td><td><b>Core</b></td><td>Ellipse {n0(M['core_w'])} × {n0(M['core_h'])}</td><td>{pc(M['core_w'] / M['d'])} × {pc(M['core_h'] / M['d'])}</td><td>At the centre of the cut</td></tr>
<tr><td class="k">D</td><td><b>Seed ring</b></td><td>Ellipse {n0(M['ring_w'])} × {n0(M['ring_h'])}</td><td>{pc(M['ring_w'] / M['d'])} × {pc(M['ring_h'] / M['d'])}</td><td>Same centre. A guide only, it is not drawn.</td></tr>
<tr><td class="k">E</td><td><b>Seeds</b></td><td>{GEO['seeds']} teardrops, {n1(M['seed_len'])} × {n1(M['seed_w'])}</td><td>{pc(M['seed_len'] / M['d'])} × {pc(M['seed_w'] / M['d'])}</td><td>Drawn {GEO['seed_len']} × {GEO['seed_w']}, scaled {GEO['seed_scale']}. One every 30° around the ring, each centred on it with its tip towards the middle.</td></tr>
<tr><td class="k"></td><td><b>Room around the seeds</b></td><td>{n1(M['gap_core_top'])} to {n1(M['gap_core_side'])} to the core, {n1(M['gap_cut_back'])} to {n1(M['gap_cut_top'])} to the skin</td><td>{pc(M['gap_core_top'] / M['d'])} to {pc(M['gap_cut_top'] / M['d'])}</td><td>Measured along the two axes of the cut</td></tr>
<tr><td class="k"></td><td><b>Turn</b></td><td>{GEO['turn']}° anticlockwise</td><td></td><td>Around the centre of the circle, after everything else</td></tr></table></div>''')
end()
section('02.3', 'Proportions', 'How much of the tile the mark fills, and how the mark sits next to the word. Use the files; these numbers are for checking.')
add(f'''<table class="keep"><tr><th>Measure</th><th>Value</th><th>How it comes about</th></tr>
<tr><td><b>Mark on the tile</b></td><td>{pc(M['d_tile'])} of the tile's width</td><td>{n0(M['d'])} of {GEO['tile']} units</td></tr>
<tr><td><b>Margin on the tile</b></td><td>{n0(M['margin'])} units, {pc(M['margin_tile'])} of the tile</td><td>({GEO['tile']} - {n0(M['d'])}) / 2 on every side. That is {pc(M['margin_d'])} of the mark, the clear space.</td></tr>
<tr><td><b>Lime on the tile</b></td><td>About {M['lime_tile'] * 100:.0f} % of the tile's area</td><td>Skin, core and seeds together. They cover about {M['lime_disc'] * 100:.0f} % of the mark's own circle.</td></tr>
<tr><td><b>Maskable icon</b></td><td>Mark at {GEO['maskable'] * 100:.0f} %: {pc(M['mask_tile'])} of the tile</td><td>{n0(M['d'])} × {GEO['maskable']} = {n1(M['mask_d'])} units, margin {n1(M['mask_margin'])} ({pc(M['mask_margin_tile'])}). The whole mark stays inside a round crop.</td></tr>
<tr><td><b>Mark in the wordmark</b></td><td>{M['wm_d_type']:.2f} × the type size</td><td>{n1(M['wm_d'])} units at type size {GEO['wm_size']}, in a {GEO['wm_w']} × {GEO['wm_h']} file</td></tr>
<tr><td><b>Gap between mark and word</b></td><td>{M['wm_gap_type']:.2f} × the type size</td><td>{n1(M['wm_gap'])} units from the mark's circle to where the word starts</td></tr>
<tr><td><b>Vertical position</b></td><td>The mark's centre sits {M['wm_rise_type']:.2f} × the type size above the baseline</td><td>{n1(M['wm_rise'])} units</td></tr>
<tr><td><b>Word</b></td><td>Weight {GEO['wm_weight']}, letter spacing {M['wm_ls_em']:.2f} em</td><td>{GEO['wm_ls']} units at type size {GEO['wm_size']}. Live text in the system font, see 04.</td></tr></table>''')
end()
section('02.4', 'Clear space and minimum size')
add(f'''<div class="grid2"><div><h3>Clear space</h3><p>Give the kiwi room to breathe. Leave a quarter of the mark's width free on every side. No text, no picture and no edge goes inside that space. The mark files and the app icon files already include it.</p>
<div class="panel" style="background:{INK};height:42mm;padding:0"><div style="position:relative;width:34mm;outline:.6pt dashed rgba(163,230,53,.8);background:rgba(163,230,53,.07)">{mark()}<div style="position:absolute;inset:{M['margin_tile'] * 100:.1f}%;border:.4pt solid rgba(255,255,255,.35)"></div></div></div>
<p class="cap">The thin square is the mark. The dashed line is its clear space: {n0(M['margin'])} units on every side of a {n0(M['d'])} unit mark.</p></div>
<div><h3>Minimum size</h3><table><tr><th>Element</th><th>Smallest on screen</th><th>Note</th></tr>
<tr><td><b>Mark alone</b></td><td>24 px</td><td>Below that the seeds close up.</td></tr>
<tr><td><b>App icon</b></td><td>32 px</td><td>The favicon size in the kit.</td></tr>
<tr><td><b>Wordmark</b></td><td>140 px wide</td><td>Smaller than that, use the mark alone.</td></tr></table>
<div style="display:flex;align-items:center;gap:10pt;margin-top:10pt"><div style="width:37mm">{img(WORD_LIGHT, 'width:100%')}</div><span class="cap">140 px</span>{tile('opennutrition-icon-dark.svg', '8.5mm')}<span class="cap">32 px</span><div style="background:{INK};border-radius:2pt">{mark('', '6.4mm')}</div><span class="cap">24 px</span></div>
<p class="small muted" style="margin-top:8pt">Shown at 96 px per inch. Nothing has been printed yet, so there are no print sizes. Test before you print small.</p></div></div>''')
end()
section('02.5', 'Versions', 'Choose by the background. The lime versions are for dark backgrounds. On light backgrounds the mark uses a darker lime, because the bright one disappears on white.', new=True)
icons = [('opennutrition-icon-dark.svg', '#000', 'Dark', 'The default', False), ('opennutrition-icon-light.svg', '#d9dce3', 'Light', 'White tile, darker lime', False),
         ('opennutrition-icon-mono.svg', '#000', 'Mono', 'One colour', False), ('opennutrition-icon-maskable.svg', '#000', 'Maskable', f'Mark at {GEO["maskable"] * 100:.0f} %, safe to crop round', True)]
add('<h3 style="margin-top:0">App icon</h3><div class="grid4">' + ''.join(f'<div class="keep"><div class="panel" style="background:{bg};height:32mm">{tile(f, "20mm", rnd)}</div><p class="cap"><b>{t}</b> · {d}<br>{f}</p></div>' for f, bg, t, d, rnd in icons) + '</div>')
marks = [('opennutrition-mark.svg', INK, 'Lime', 'For dark backgrounds'), ('opennutrition-mark-light.svg', '#ffffff', 'Lime on light', 'For light backgrounds'),
         ('opennutrition-mark-mono.svg', '#262c36', 'Mono', 'One colour, on dark'), ('opennutrition-mark-black.svg', GREEN, 'Black', 'One colour, and on lime')]
add('<h3>Mark</h3><div class="grid4">' + ''.join(f'<div class="keep"><div class="panel" style="background:{bg};height:32mm;border:.5pt solid #e3e6ec"><div style="width:26mm">{svg("logo/" + f)}</div></div><p class="cap"><b>{t}</b> · {d}<br>{f}</p></div>' for f, bg, t, d in marks) + '</div>')
add(f'''<h3>Wordmark</h3><div class="grid2">
<div class="keep"><div class="panel" style="background:{INK};height:30mm;padding:0"><div style="width:70mm">{img(WORD_DARK, 'width:100%')}</div></div><p class="cap"><b>Dark</b> · Ground included<br>opennutrition-wordmark-dark.svg / .png</p></div>
<div class="keep"><div class="panel" style="background:#fff;height:30mm;padding:0;border:.5pt solid #e3e6ec"><div style="width:70mm">{img(WORD_LIGHT, 'width:100%')}</div></div><p class="cap"><b>Light</b> · White included<br>opennutrition-wordmark-light.svg / .png</p></div></div>
<p>There is also a transparent wordmark for dark backgrounds: opennutrition-wordmark.svg.</p>
<div class="callout"><b>Good to know.</b> The wordmark SVGs contain live text in the system font, so the letters differ a little from computer to computer. When it has to look the same everywhere, use the PNG.</div>''')
end()
section('02.6', 'Backgrounds')
add(f'''<table class="keep"><tr><th>Background</th><th>Use</th><th>Why</th></tr>
<tr><td><b>The dark ground, black, dark grey</b></td><td>Lime mark, dark icon, dark wordmark</td><td>The logo at its best. Use it whenever you can.</td></tr>
<tr><td><b>White, light grey</b></td><td>Lime on light, light icon, light wordmark</td><td>The bright lime disappears on white ({contrast(GREEN, '#ffffff')}).</td></tr>
<tr><td><b>Lime</b></td><td>Black mark</td><td>Lime on lime is invisible.</td></tr>
<tr><td><b>Other colours and photographs</b></td><td>The dark icon, which brings its own ground</td><td>The lime mark does not go on other colours.</td></tr></table>''')
end()
section('02.7', 'Misuse', 'These break the logo, at every size.')
MK = 'logo/opennutrition-mark.svg'
d = [(f'<div style="width:13mm;transform:scaleX(1.4)">{svg(MK)}</div>', INK, 'Stretch or squash it'),
     (f'<div style="width:18mm">{svg(MK).replace(GREEN, "#38bdf8")}</div>', INK, 'Use another colour'),
     (f'<div style="width:18mm;transform:rotate(135deg)">{svg(MK)}</div>', INK, 'Turn it. It looks up and to the right.'),
     (f'<div style="width:18mm;transform:scaleX(-1)">{svg(MK)}</div>', INK, 'Mirror it'),
     (f'<div style="width:18mm;filter:drop-shadow(0 0 2mm {GREEN})">{svg(MK)}</div>', INK, 'Add glows, shadows or outlines'),
     (f'<div style="width:18mm">{svg(MK)}</div>', '#7c3aed', 'Put the lime mark on other colours'),
     (f'<div style="width:18mm">{svg(MK)}</div>', '#ffffff', 'Use the bright lime on white'),
     (f'<p style="font:700 11pt Georgia,serif;margin:0;color:{GREEN};max-width:none">Open Nutrition</p>', INK, 'Retype it or change the spelling')]
add('<div class="grid4">' + ''.join(f'<div class="keep"><div class="panel no" style="background:{bg};height:21mm;{"border:.5pt solid #e3e6ec;" if bg == "#ffffff" else ""}">{x}</div><p class="cap">{t}</p></div>' for x, bg, t in d) + '</div>')
end()
section('02.8', 'Next to openGym', 'openNutrition and openGym are sister apps. When they appear together, they appear as equals.', keep=True)
add(f'''<div class="grid2 keep"><div class="panel" style="background:#000;gap:8mm"><img src="{data('website/img/opengym-icon-512.png')}" style="width:16mm;border-radius:23%">{tile('opennutrition-icon-dark.svg', '16mm')}</div>
<div><table>
<tr><td><b>Same size</b></td><td>Same tile, same corner rounding. Neither is the big one.</td></tr>
<tr><td><b>Distance</b></td><td>Half an icon's width between them.</td></tr>
<tr><td><b>Order</b></td><td>openGym first, openNutrition second. It was here first.</td></tr>
<tr><td><b>Never merge</b></td><td>No kiwi on the barbell, no barbell in the kiwi.</td></tr>
<tr><td><b>In text</b></td><td>"The sister app of openGym". Both names keep their capital letter in the middle.</td></tr></table></div></div>
<p class="small muted">The openGym icon shown here is openGym's own file. Its rules are in the openGym brand guidelines at opengym.ch/brand.</p>''')
end()

# ---- 03 colour
chapter('03', 'Colour', 'One lime, lots of dark.')
section('03.1', 'Palette', 'The colours are the same family as openGym. The lime and the ground are identical in both, so the two icons belong together at a glance.')
cols = [('Lime', '#A3E635', '163 230 53', INK, 'The mark, the word Nutrition, buttons and links on dark'),
        ('Ground', '#0C0E12', '12 14 18', LIGHT, 'The icon tile, dark figures, text on lime'),
        ('Mono', '#F2F2F7', '242 242 247', INK, 'The one-colour mark, "open" on dark'),
        ('Lime on light', '#65A30D', '101 163 13', INK, 'The mark and other shapes on light backgrounds'),
        ('Green text on light', '#4D7C0F', '77 124 15', '#ffffff', 'Words and links on light backgrounds')]
add('<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:7pt;margin-bottom:10pt">' + ''.join(f'<div class="sw keep" style="background:{h};color:{ink};{"border:.5pt solid #e3e6ec;" if n == "Mono" else ""}"><b>{n}</b>{h}</div>' for n, h, r, ink, u in cols) + '</div>')
add('<table class="keep"><tr><th>Name</th><th>HEX</th><th>RGB</th><th>Use</th></tr>' + ''.join(f'<tr><td><b>{n}</b></td><td>{h}</td><td>{r}</td><td>{u}</td></tr>' for n, h, r, ink, u in cols) + '</table>')
add('<p class="small muted">On screens, HEX is the reference. There are no print values yet, because nothing has been printed. The colours are in the kit as CSS variables and JSON.</p>')
end()
section('03.2', 'Contrast', 'Text needs 4.5 : 1, large type and shapes need 3 : 1 (WCAG 2.2 AA). The ratios are calculated from the HEX values.', new=True)
rows = [('Lime #A3E635', 'Ground', GREEN, INK, 'Everything'), ('Ground #0C0E12', 'Lime', INK, GREEN, 'Text on lime buttons'), ('Mono #F2F2F7', 'Ground', MONO, INK, 'Text on dark'),
        ('Green text #4D7C0F', 'White', ONL, '#ffffff', 'Words and links on light'), ('Lime on light #65A30D', 'White', ONL_SHAPE, '#ffffff', 'Shapes and large type only'), ('Lime #A3E635', 'White', GREEN, '#ffffff', 'Nothing. Do not.')]
add('<table class="keep"><tr><th>Colour</th><th>On</th><th>Contrast</th><th>Good for</th></tr>' + ''.join(f'<tr><td><b>{a}</b></td><td>{b}</td><td>{contrast(x, y)}</td><td{" class=bad" if "Nothing" in u else ""}>{u}</td></tr>' for a, b, x, y, u in rows) + '</table>')
add(f'''<h3>Rules</h3><table class="keep">
<tr><td style="width:34%"><b>Use lime as a signal</b></td><td>A button, a link, the word Nutrition. If everything is lime, nothing is.</td></tr>
<tr><td><b>Put the ground on lime, never white</b></td><td>Text on a lime button is #0C0E12.</td></tr>
<tr><td><b>On light: shapes #65A30D, words #4D7C0F</b></td><td>The first is too light for small text.</td></tr>
<tr><td><b>Active is green words, not a green block</b></td><td>A selected tab or link turns green. It does not get a filled bar.</td></tr></table>
<div class="callout"><b>Where the lime lives today.</b> The lime is the colour of the logo, the app icon and the website. Inside the app the interface accent is a system green (#30D158 on dark, #1A7832 on light) on a black surface, the same family as openGym's interface. Do not recolour the logo to match it.</div>''')
end()

# ---- 04 type
chapter('04', 'Typography', 'Big numbers, short words.')
section('04.1', 'Typefaces', 'The app and the website use the font the device already has. It feels native and loads nothing.')
add(f'''<table><tr><th>Role</th><th>Typeface</th><th>Where</th></tr>
<tr><td><b>Interface</b></td><td>The platform's own font: SF Pro on Apple devices, Roboto on Android, Segoe UI on Windows</td><td>The app and the website. No web fonts.</td></tr>
<tr><td><b>Wordmark</b></td><td>The system font at weight {GEO['wm_weight']}, letter spacing {M['wm_ls_em']:.2f} em</td><td>Only inside the logo. Live text in the SVG, fixed in the PNG. Never type the logo out.</td></tr>
<tr><td><b>This document</b></td><td>Inter</td><td>The PDF you are reading, like openGym's.</td></tr></table>
<h3>Type scale on the website</h3><table class="keep"><tr><th>Style</th><th>Size</th><th>Weight</th><th>Letter spacing</th></tr>
<tr><td><b>Display</b></td><td>44 to 92 px</td><td>Bold</td><td>-0.045 em</td></tr>
<tr><td><b>Heading</b></td><td>31 to 54 px</td><td>Bold</td><td>-0.035 em</td></tr>
<tr><td><b>Lead</b></td><td>18 to 21 px</td><td>Regular</td><td>-0.01 em</td></tr>
<tr><td><b>Body</b></td><td>16 to 17 px</td><td>Regular</td><td>-0.01 em</td></tr>
<tr><td><b>Small</b></td><td>14 to 15 px</td><td>Regular, Semibold</td><td>-0.01 em</td></tr></table>
<div class="panel keep" style="background:{INK};color:{MONO};flex-direction:column;align-items:flex-start;padding:14pt 16pt;margin-top:6pt">
<span style="font-size:40pt;font-weight:700;letter-spacing:-.045em;line-height:1">967 kcal</span>
<span style="font-size:17pt;font-weight:700;letter-spacing:-.03em;margin-top:6pt;color:{GREEN}">Eat like you train.</span>
<span style="font-size:10pt;color:#a1a1a6;margin-top:4pt">Unknown is not zero. Every entry keeps its snapshot.</span></div>
<h3>Rules</h3><table class="keep">
<tr><td style="width:30%"><b>Big numbers, short words</b></td><td>Headlines are bold and tight. Body text is regular and relaxed.</td></tr>
<tr><td><b>Steady numbers</b></td><td>Tabular figures for kcal, grams and tables, so they do not jump while they change.</td></tr>
<tr><td><b>Sentence case</b></td><td>No all-caps headlines, no Title Case Like This.</td></tr></table>''')
end()

# ---- 05 icons
chapter('05', 'Icons and platform marks', 'The kiwi, wherever there is no room for the word.')
section('05.1', 'App icon', 'The lime mark on the dark ground, centred, nothing else. The master is square. Let the phone or the store round the corners.')
add(f'''<div style="display:flex;gap:12pt;align-items:flex-end;margin:6pt 0 10pt">
{tile('opennutrition-icon-dark.svg', '44mm')}{tile('opennutrition-icon-dark.svg', '26mm')}{tile('opennutrition-icon-dark.svg', '14mm')}{tile('opennutrition-icon-dark.svg', '8mm')}
<div style="width:44mm;margin-left:10pt;line-height:0">{svg('icons/opennutrition-icon-dark.svg')}</div></div>
<p class="cap">Left: the icon as a phone rounds it. Right: the square master, as it is in the kit.</p>
<table class="keep"><tr><th>Where</th><th>Files</th><th>Notes</th></tr>
<tr><td><b>Web app on the home screen</b></td><td>192 and 512 px, plus a maskable 512 px</td><td>The maskable icon draws the mark at {GEO['maskable'] * 100:.0f} %, so a round or squircle crop never cuts it.</td></tr>
<tr><td><b>iPhone home screen (web app)</b></td><td>Touch icon, 180 px</td><td>The dark icon, square.</td></tr>
<tr><td><b>Browser tab</b></td><td>Favicon, 32 px</td><td>The smallest size the icon is made for.</td></tr>
<tr><td><b>iPhone app</b></td><td>Drawn from the dark icon SVG</td><td>In preparation. Not in the App Store.</td></tr>
<tr><td><b>Kit</b></td><td>SVG and PNG 1024, 512, 192, 180, 96, 48, 32</td><td>Light and mono as SVG and PNG 1024, maskable as SVG.</td></tr></table>
<h3>The four versions</h3><table class="keep">
<tr><td style="width:22%"><b>Dark</b></td><td>The default. Lime on the ground.</td></tr>
<tr><td><b>Light</b></td><td>White tile, darker lime #65A30D.</td></tr>
<tr><td><b>Mono</b></td><td>Near-white #F2F2F7 on the ground, for places that allow one colour.</td></tr>
<tr><td><b>Maskable</b></td><td>The dark icon with a smaller mark, for launchers that crop.</td></tr></table>
<p class="small muted">There are no Android, watch or notification icons yet. When they are made, they are drawn from the same file and added here.</p>''')
end()

# ---- 06 principles
chapter('06', 'Design principles', 'The rules the app keeps.')
section('06.1', 'Principles', 'These come from the product, not from a mood board. Each one is something the app does today.')
add('''<table><tr><th style="width:30%">Principle</th><th>What it means</th></tr>
<tr><td><b>Unknown is not zero</b></td><td>A missing value stays missing. A total with a gap is shown as "≥", an eyeballed entry as "~". The vitamin report says "not enough data" instead of inventing a "low".</td></tr>
<tr><td><b>History does not change</b></td><td>Every entry keeps a snapshot of the food data it was logged with. Fixing a product later never rewrites last month.</td></tr>
<tr><td><b>No black box</b></td><td>One screen shows every rule behind the targets, filled in with the user's own numbers and with the published sources next to it.</td></tr>
<tr><td><b>Fast on purpose</b></td><td>One Track button opens everything. A test counts the taps: search and log in 6 or fewer, scan in 4, quick entry in 4, repeat in 2.</td></tr>
<tr><td><b>The model suggests, the database counts</b></td><td>AI may guess what is on a plate. It never supplies the nutrients, and the user confirms everything.</td></tr>
<tr><td><b>No advice it cannot back</b></td><td>No dosing advice, no medical advice. It shows labels and does maths.</td></tr>
<tr><td><b>Nobody is shamed</b></td><td>Streaks survive an empty morning. No red warnings for a pizza.</td></tr>
<tr><td><b>Nothing phones home</b></td><td>No ads, no analytics, no telemetry. Only the barcode or the search words looked up online leave the server.</td></tr></table>''')
add('''<h3>Interface</h3><div class="grid2"><div><table>
<tr><td><b>Surfaces</b></td><td>A neutral grey ramp on true black. Light mode mirrors it.</td></tr>
<tr><td><b>One accent</b></td><td>Green is spent on progress, active states and the main action. Everything else is grey.</td></tr>
<tr><td><b>Macros</b></td><td>Protein, carbs and fat each have a fixed colour, checked for colour-blind readers.</td></tr>
<tr><td><b>Rings</b></td><td>Up to four on Today. The user chooses what each shows and its colour.</td></tr></table></div><div><table>
<tr><td><b>Corners</b></td><td>8, 12, 16 and 22 px. Cards 14 px.</td></tr>
<tr><td><b>Motion</b></td><td>Short: 140 and 220 ms. A press scales a control to 97 %.</td></tr>
<tr><td><b>Reduce motion</b></td><td>Respected. Animations and transitions switch off.</td></tr>
<tr><td><b>Numbers</b></td><td>Tabular figures, so totals do not jump.</td></tr></table></div></div>
<h3>Website</h3><p>Plain hand-written HTML, CSS and a little JavaScript. No build step, no framework, no external fonts, no CDN, no tracker. Dark is the default and light follows the system. Active states are green words only. A callout is a thin straight line on the left, nothing else.</p>''')
end()

# ---- 07 imagery
chapter('07', 'Imagery', 'The real app, and nothing made up.')
section('07.1', 'Screenshots', 'The only pictures openNutrition uses are its own screens.')
shots = [('today-dark.png', 'Today'), ('food-sheet-dark.png', 'Logging a portion'), ('checkin-dark.png', 'Weekly check-in'), ('supplements-dark.png', 'Supplements')]
add('<div class="grid4 keep" style="gap:10pt;margin-bottom:8pt">' + ''.join(f'<div><img class="shot" src="{data("docs/screenshots/" + f)}"><p class="cap"><b>{t}</b></p></div>' for f, t in shots) + '</div>')
add('''<div class="grid2"><div><h3>Rules</h3><table>
<tr><td><b>Real screens</b></td><td>Screenshots are taken from the app. Do not mock one up.</td></tr>
<tr><td><b>Believable data</b></td><td>Real food names, amounts that add up.</td></tr>
<tr><td><b>One theme per view</b></td><td>Never mix them. A dark page shows dark screens, a light page light ones. Every screenshot exists in both themes, swapped with the page theme.</td></tr>
<tr><td><b>Frame</b></td><td>On the website: a plain phone outline drawn in CSS, no photo of a device. WebP, 585 px wide.</td></tr></table></div>
<div><h3>What does not exist</h3><p>There is no brand photography and there are no illustrations. No food photos, no bodies, no before and after. If photos are ever needed, this chapter gets its rules first.</p>
<div class="callout" style="margin-top:6pt"><b>Not brand material.</b> Food data and product pictures come from open datasets and keep their own licences. Open Food Facts images are under CC BY-SA. Do not use them as openNutrition imagery.</div></div></div>''')
end()

# ---- 08 voice
chapter('08', 'Voice and tone', 'A friend who happens to know nutrition.')
section('08.1', 'How openNutrition writes', 'Plain, human, a little funny. No hype.')
add('''<div class="grid2"><div><table>
<tr><td><b>Plain words, short sentences</b></td><td>"You" and "your". If a sentence needs a second read, cut it in two.</td></tr>
<tr><td><b>Say what it does</b></td><td>And what it does not. No "revolutionary", no "smart", no "journey".</td></tr>
<tr><td><b>A little funny</b></td><td>Never at the user's cost. Nobody is shamed for a pizza or a missed day.</td></tr>
<tr><td><b>No advice it cannot back</b></td><td>No dosing tips, no medical claims.</td></tr></table></div>
<div><h3 style="margin-top:0">Like this</h3><span class="chip">Wine still does not count as water.</span><span class="chip">500 mg of magnesium citrate is not 500 mg of magnesium.</span><span class="chip">Not enough data.</span>
<h3>Not like this</h3><span class="chip" style="text-decoration:line-through">Unlock your ultimate nutrition journey!</span><span class="chip" style="text-decoration:line-through">Error 0x81: operation failed</span><span class="chip" style="text-decoration:line-through">You went over your calories. Again.</span></div></div>
<h3>Mechanics</h3><table class="keep">
<tr><td style="width:22%"><b>Name</b></td><td>openNutrition, always. Never OpenNutrition, Open Nutrition or opennutrition, also at the start of a sentence.</td></tr>
<tr><td><b>Punctuation</b></td><td>No em dashes. Use a full stop, a comma or a colon.</td></tr>
<tr><td><b>Case</b></td><td>Sentence case for buttons, titles and menus.</td></tr>
<tr><td><b>Numbers</b></td><td>Digits with their unit: 200 g, 0.5 %, 2.2 g/kg.</td></tr>
<tr><td><b>Claims</b></td><td>Nothing the repository does not back up. Numbers on the website are checked against the code when they change.</td></tr>
<tr><td><b>Languages</b></td><td>Six: English, German, French, Italian, Spanish and Portuguese. The same voice in each.</td></tr></table>''')
end()

# ---- 09 applications
chapter('09', 'Applications', 'Where the brand appears today.')
section('09.1', 'What exists', 'openNutrition is in private beta, so this list is short. It grows when the product does.')
add(f'''<table><tr><th style="width:24%">Where</th><th>What is used</th><th style="width:26%">Status</th></tr>
<tr><td><b>Website</b></td><td>The mark with the name next to it in the header and footer, favicon, touch icon, this brand page</td><td>Live at opennutrition.ch, not indexed</td></tr>
<tr><td><b>Web app</b></td><td>The dark icon on the home screen, the maskable icon on Android launchers</td><td>In use, private beta</td></tr>
<tr><td><b>iPhone app</b></td><td>App icon and launch screen, both from the dark icon</td><td>In preparation, not in the App Store</td></tr>
<tr><td><b>Repository</b></td><td>The dark wordmark PNG at the top of the README</td><td>Private</td></tr>
<tr><td><b>Brand kit</b></td><td>Logo, icons, colours and this handbook</td><td>opennutrition.ch/brand</td></tr></table>
<div class="panel keep" style="background:{INK};height:50mm;gap:10mm;margin:8pt 0 4pt">{tile('opennutrition-icon-dark.svg', '24mm')}<div style="width:92mm">{img(WORD_DARK, 'width:100%')}</div></div>
<p class="cap">The two things that are in use everywhere today: the dark icon and the dark wordmark.</p>
<h3>Not there yet</h3><p>Store listings, banners, social media graphics, print and merchandise do not exist. Nothing in this handbook should be read as if they did. When one of them is made, it is built from the kit files, checked against chapters 02 and 03, and added here.</p>''')
end()

# ---- 10 use
chapter('10', 'Using the brand', 'Permissions, licences and contact.')
section('10.1', 'Permissions and licences')
add('''<table><tr><th>You may</th><th>Please don't</th></tr>
<tr><td>Use the logo when you write about openNutrition or link to it</td><td>Use it in a way that makes your product look like it is openNutrition</td></tr>
<tr><td>Use the logo for something you build that works with openNutrition</td><td>Make it look like openNutrition made or endorses your product</td></tr>
<tr><td>Show openNutrition and openGym together, as in 02.8</td><td>Merge the two marks, or redraw either of them</td></tr></table>
<h3>Licences at a glance</h3><table class="keep">
<tr><td style="width:24%"><b>Source code</b></td><td>AGPL-3.0-or-later. The repository is private during the beta.</td></tr>
<tr><td><b>Name and logo</b></td><td>Use them as described in this handbook. Ask when in doubt.</td></tr>
<tr><td><b>Food data</b></td><td>Keeps its own licences: Open Food Facts (data ODbL, images CC BY-SA), USDA FoodData Central (public domain, CC0), Swiss Food Composition Database (free to use with acknowledgement), NIH Dietary Supplement Label Database (public domain).</td></tr></table>
<h3>Files</h3><table class="keep">
<tr><td style="width:24%"><b>logo/</b></td><td>The mark in lime, lime on light, mono and black (SVG). The wordmark dark and light (SVG, PNG) and transparent (SVG).</td></tr>
<tr><td><b>icons/</b></td><td>The app icon: dark (SVG, PNG 1024 to 32), light and mono (SVG, PNG 1024), maskable (SVG).</td></tr>
<tr><td><b>colors/</b></td><td>opennutrition-colors.css (CSS variables) and opennutrition-colors.json.</td></tr>
<tr><td><b>Handbook</b></td><td>opennutrition-brand-guidelines.pdf, this document.</td></tr></table>
<h3>Contact</h3><p>Not sure whether a use is fine? Ask: contact@duarte-santos.ch.</p>''')
end()

# ---- back cover
add(f'''<section class="chap"><div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8mm">
<div style="width:104mm">{img(WORD_DARK, 'width:100%')}</div>
<p style="color:#9aa0ad;font-size:9pt;margin:0;max-width:none">opennutrition.ch · the sister app of openGym</p></div></section>''')

print(f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>openNutrition brand guidelines</title><style>{CSS}</style></head><body>{"".join(P)}</body></html>')
