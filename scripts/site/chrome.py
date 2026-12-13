"""The shared frame of every opennutrition.ch page, the way opengym.ch has it: one nav bar, one menu
sheet, one Contents drawer and one footer, byte-identical on every page. Pages are written as
website/src/<page>.html (only what goes inside <main>, plus a small header block) and this script
wraps them into website/<page>.html.   python3 scripts/site/chrome.py"""
import pathlib, re, html
ROOT = pathlib.Path(__file__).resolve().parents[2] / 'website'
SPRITE = (ROOT / 'src' / '_sprite.html').read_text()
GH = 'https://github.com/DuarteSantos8/openNutrition'
DC = 'https://discord.gg/e62jY6fwVb'
BMC_PATH = 'M20.216 6.415l-.132-.666c-.119-.598-.388-1.163-1.001-1.379-.197-.069-.42-.098-.57-.241-.152-.143-.196-.366-.231-.572-.065-.378-.125-.756-.192-1.133-.057-.325-.102-.69-.25-.987-.195-.4-.597-.634-.996-.788a5.723 5.723 0 00-.626-.194c-1-.263-2.05-.36-3.077-.416a25.834 25.834 0 00-3.7.062c-.915.083-1.88.184-2.75.5-.318.116-.646.256-.888.501-.297.302-.393.77-.177 1.146.154.267.415.456.692.58.36.162.737.284 1.123.366 1.075.238 2.189.331 3.287.37 1.218.05 2.437.01 3.65-.118.299-.033.598-.073.896-.119.352-.054.578-.513.474-.834-.124-.383-.457-.531-.834-.473-.466.074-.96.108-1.382.146-1.177.08-2.358.082-3.536.006a22.228 22.228 0 01-1.157-.107c-.086-.01-.18-.025-.258-.036-.243-.036-.484-.08-.724-.13-.111-.027-.111-.185 0-.212h.005c.277-.06.557-.108.838-.147h.002c.131-.009.263-.032.394-.048a25.076 25.076 0 013.426-.12c.674.019 1.347.067 2.017.144l.228.031c.267.04.533.088.798.145.392.085.895.113 1.07.542.055.137.08.288.111.431l.319 1.484a.237.237 0 01-.199.284h-.003c-.037.006-.075.01-.112.015a36.704 36.704 0 01-4.743.295 37.059 37.059 0 01-4.699-.304c-.14-.017-.293-.042-.417-.06-.326-.048-.649-.108-.973-.161-.393-.065-.768-.032-1.123.161-.29.16-.527.404-.675.701-.154.316-.199.66-.267 1-.069.34-.176.707-.135 1.056.087.753.613 1.365 1.37 1.502a39.69 39.69 0 0011.343.376.483.483 0 01.535.53l-.071.697-1.018 9.907c-.041.41-.047.832-.125 1.237-.122.637-.553 1.028-1.182 1.171-.577.131-1.165.2-1.756.205-.656.004-1.31-.025-1.966-.022-.699.004-1.556-.06-2.095-.58-.475-.458-.54-1.174-.605-1.793l-.731-7.013-.322-3.094c-.037-.351-.286-.695-.678-.678-.336.015-.718.3-.678.679l.228 2.185.949 9.112c.147 1.344 1.174 2.068 2.446 2.272.742.12 1.503.144 2.257.156.966.016 1.942.053 2.892-.122 1.408-.258 2.465-1.198 2.616-2.657.34-3.332.683-6.663 1.024-9.995l.215-2.087a.484.484 0 01.39-.426c.402-.078.787-.212 1.074-.518.455-.488.546-1.124.385-1.766zm-1.478.772c-.145.137-.363.201-.578.233-2.416.359-4.866.54-7.308.46-1.748-.06-3.477-.254-5.207-.498-.17-.024-.353-.055-.47-.18-.22-.236-.111-.71-.054-.995.052-.26.152-.609.463-.646.484-.057 1.046.148 1.526.22.577.088 1.156.159 1.737.212 2.48.226 5.002.19 7.472-.14.45-.06.899-.13 1.345-.21.399-.072.84-.206 1.08.206.166.281.188.657.162.974a.544.544 0 01-.169.364z'
LINKS = [('/#features', 'Features'), ('/#screens', 'Screenshots'), ('/#download', 'Get it'), ('/docs', 'Docs'), ('/faq', 'FAQ'), ('/about', 'About')]

def nav():
    quick = ''.join(f'\n    <a class="ql site" href="{h}">{t}</a>' for h, t in LINKS)
    rows = ''.join(f'\n    <a class="nl" href="{h}">{t}</a>' for h, t in LINKS)
    coffee = f'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="{BMC_PATH}"/></svg>'
    return f'''<nav><div class="wrap nav-in">
  <a class="brand" href="/" aria-label="openNutrition">
    <img class="brand-kiwi" src="/brand/kit/logo/opennutrition-mark.svg" alt="" width="26" height="26"><span class="brand-word">open<span>Nutrition</span></span>
  </a>
  <div class="nav-quick">{quick}
    <a class="ql" href="{GH}" rel="noopener">GitHub</a>
    <a class="ql" href="{DC}" rel="noopener">Discord <span data-dc="members"></span></a>
    <a class="ql coffee" href="https://buymeacoffee.com/duartesantos" rel="noopener" aria-label="Buy me a coffee">{coffee}</a>
    <a class="cta" href="/#download">Download</a>
  </div>
  <button class="nav-toggle" id="navtoggle" aria-expanded="false" aria-controls="sitemenu" aria-label="Menu">
    <span></span><span></span>
  </button>
</div></nav>

<div class="navsheet" id="sitemenu" role="navigation" aria-label="Site" aria-hidden="true">
  <div class="nl-rows">{rows}
    <a class="nl" href="{GH}" rel="noopener">GitHub</a>
    <a class="nl" href="{DC}" rel="noopener">Discord <span data-dc="members"></span></a>
    <a class="nl coffee" href="https://buymeacoffee.com/duartesantos" rel="noopener">Buy me a coffee! {coffee}</a>
  </div>
</div>
'''

def drawer(onpage):
    items = ''.join(f'\n  <a class="side-link" href="#{i}"><b>{html.escape(t)}</b>{f"<span>{html.escape(s)}</span>" if s else ""}</a>' for i, t, s in onpage)
    return f'''<button class="toc-btn" id="tocbtn" aria-expanded="false" aria-controls="menu">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h10"/></svg>
  Contents
</button>
<aside class="side" id="menu" aria-label="Contents" aria-hidden="true">
  <div class="side-top">
    <p class="side-title">Contents</p>
    <button class="rail-close" aria-label="Close contents"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button>
  </div>
  <p class="side-label">On this page</p>{items}
  <p class="side-label">More</p>
  <a class="side-link" href="/"><b>Home</b><span>What it is, screenshots, download</span></a>
  <a class="side-link" href="/docs"><b>Docs</b><span>Apps, self-hosting, settings, data</span></a>
  <a class="side-link" href="/faq"><b>FAQ</b><span>Short answers</span></a>
  <a class="side-link" href="/about"><b>About</b><span>Why it exists, who makes it</span></a>
  <a class="side-link" href="/brand"><b>Brand</b><span>Logo, colours, the kit</span></a>
  <a class="side-link" href="/privacy"><b>Privacy</b><span>What happens with your data</span></a>
</aside>
'''

FOOT = f'''<footer><div class="wrap foot">
  <span class="c">openNutrition · AGPL-3.0 · © 2026 <a href="https://duarte-santos.ch" rel="noopener">Duarte Santos</a> · the sister app of <a href="https://opengym.ch" rel="noopener">openGym</a></span>
  <div class="links">
    <a href="/docs">Docs</a>
    <a href="/faq">FAQ</a>
    <a href="/about">About</a>
    <a href="/brand">Brand</a>
    <a href="/privacy">Privacy</a>
    <a href="{GH}" rel="noopener">GitHub</a>
    <a href="{GH}/blob/main/CHANGELOG.md" rel="noopener">Changelog</a>
    <a href="{GH}/blob/main/NOTICE.md" rel="noopener">Licences</a>
    <a href="{DC}" rel="noopener">Discord</a>
    <a href="/#download">Download</a>
  </div>
</div></footer>
'''

def page(src):
    s = src.read_text()
    meta = dict(re.findall(r'^<!--\s*(\w+):\s*(.*?)\s*-->$', s, flags=re.M))
    body = re.sub(r'^<!--\s*\w+:.*?-->\n', '', s, flags=re.M)
    onpage = [(m.group(1), re.sub(r'<[^>]+>', '', m.group(2)), '') for m in re.finditer(r'<h2 id="([^"]+)"[^>]*>(.*?)</h2>', body)]
    if src.stem == 'index':
        onpage = [(m.group(1), m.group(2), m.group(3)) for m in re.finditer(r'<section id="([^"]+)" data-toc="([^"|]+)\|([^"]*)"', body)]
        body = re.sub(r' data-toc="[^"]*"', '', body)
    if meta.get('layout') == 'ref':
        # Phones show every table row as a card; each cell carries its column's name for that.
        def label(t):
            heads = [re.sub(r'<[^>]+>', '', h).strip() for h in re.findall(r'<th[^>]*>(.*?)</th>', (re.search(r'<thead>(.*?)</thead>', t.group(0), flags=re.S) or re.match('', '')).group(0) if '<thead>' in t.group(0) else '', flags=re.S)]
            if not heads: return t.group(0)
            def row(r):
                i = [0]
                def cell(c):
                    lab = heads[i[0]] if i[0] < len(heads) else ''; i[0] += 1
                    return f'<td data-label="{html.escape(lab)}"' + c.group(1)
                return re.sub(r'<td(?![^>]*data-label)([ >])', cell, r.group(0))
            return re.sub(r'<tr>.*?</tr>', row, t.group(0), flags=re.S)
        body = re.sub(r'<table.*?</table>', label, body, flags=re.S)
        toc = []
        for m in re.finditer(r'<h([23]) id="([^"]+)"[^>]*>(.*?)</h[23]>', body):
            t = html.escape(re.sub(r'<[^>]+>', '', m.group(3)))
            if m.group(1) == '2': toc.append([f'<a class="ref-toc-a" href="#{m.group(2)}">{t}</a>', []])
            elif toc: toc[-1][1].append(f'<a class="ref-toc-a ref-toc-sub" href="#{m.group(2)}">{t}</a>')
        nav_html = ''.join(f'\n  <div class="ref-toc-group">{a}' + (f'<div class="ref-toc-subs">{"".join(sub)}</div>' if sub else '') + '</div>' for a, sub in toc)
        body = f'<main id="main" class="wrap ref">\n<nav class="ref-toc" aria-label="On this page">{nav_html}\n</nav>\n<article class="ref-doc prose">\n{body.strip()}\n</article>\n</main>'
        css = meta.get('css', '')
        meta['css'] = ('/ref.css?v=2 ' + css).strip()
    extra_css = ''.join(f'\n<link rel="stylesheet" href="{c}">' for c in meta.get('css', '').split() if c)
    title = meta['title']; desc = meta['description']
    canon = 'https://opennutrition.ch/' + ('' if src.stem == 'index' else src.stem)
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta name="theme-color" content="#000000">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{canon}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="openNutrition">
<link rel="canonical" href="{canon}">
<link rel="icon" type="image/png" sizes="32x32" href="/img/favicon-32.png">
<link rel="icon" type="image/svg+xml" href="/brand/kit/icons/opennutrition-icon-dark.svg">
<link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
<link rel="stylesheet" href="/styles.css?v=4">{extra_css}
<script>
document.documentElement.className += ' js'
try {{ if (!sessionStorage.getItem('on-intro')) {{ sessionStorage.setItem('on-intro', '1'); document.documentElement.className += ' intro' }} }} catch (e) {{ document.documentElement.className += ' intro' }}
</script>
<!-- Umami page counter for opennutrition.ch (self-hosted, no cookies). -->
<script defer src="https://stats.duarte-santos.ch/script.js" data-website-id="5e9f60db-3eb2-4372-bd34-39c3d4955b8b" data-domains="opennutrition.ch"></script>
</head>
<body class="topnav{" ref-page" if meta.get("layout") == "ref" else ""}">
<a class="skip" href="#main">Skip to content</a>
{SPRITE}
{nav()}
{drawer(onpage)}
{body.strip()}

{FOOT}
<script src="/site.js?v=2" defer></script>{''.join(f'<script src="{j}" defer></script>' for j in meta.get('js', '').split())}
</body>
</html>
'''

for src in sorted((ROOT / 'src').glob('*.html')):
    if src.name.startswith('_'): continue
    (ROOT / src.name).write_text(page(src))
    print('built', src.name)
