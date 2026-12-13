# The openNutrition website

Plain hand-written HTML, CSS and a little vanilla JavaScript. No build step, no framework, no
external fonts, no CDN, no tracker. It works opened straight from the file system (`file://`) and
behind nginx.

Every page carries `<meta name="robots" content="noindex">` while openNutrition is a private beta.
Take it out only when the project goes public.

## Pages

| File | What it is |
| --- | --- |
| `index.html` | The product page: hero, logging, targets, how the numbers are calculated, vitamins, supplements, openGym, privacy, comparison, quick start, FAQ teaser |
| `docs.html` | Self-hosting docs with a contents column (sticky on wide screens, a drawer on phones) |
| `faq.html` | 24 questions in five groups, each one a `<details>` with its own `id` to link to |
| `brand.html` | Brand page: logo with its construction, versions, clear space, do and don't, colour, type, voice, openGym, downloads. The contents column has the two download buttons under the menu on wide screens; on phones the buttons in the page head do that job |
| `about.html`, `privacy.html` | Short text pages |
| `styles.css` | One stylesheet for every page. Colours are tokens on `:root`; dark is the default, light follows the system |
| `site.js` | Theme button, phone menu, copy buttons on code, the contents column and its scrollspy, reveal on scroll. Every page is complete without it |
| `brand/brand.css`, `brand/brand.js` | Only what the brand page needs (figures, swatches that copy their hex value) |
| `brand/kit/` | The downloadable logo files, copied from `../assets/logo/`, the handbook `opennutrition-brand-guidelines.pdf` (made by `../scripts/brand/`), plus `opennutrition-brand-kit.zip` |
| `img/` | Screenshots as WebP, the favicon and touch icon, and openGym's own icon for the two "sister apps" figures |

## Editing

- The top bar and the footer are repeated in every HTML file. Change one, change all six. The only
  difference between pages is which nav link has `aria-current="page"`.
- Links between pages use the file name (`docs.html`), so they also work from `file://`.
- Theme: `styles.css` has the light tokens twice, once for `prefers-color-scheme: light` and once
  for `:root[data-theme="light"]`. Keep the two blocks the same. `?theme=light` or `?theme=dark`
  forces a theme for one view (handy for screenshots) and switches the scroll reveals off.
- Active states are green words only, never a filled block. Callouts (`.note`) are a thin straight
  line on the left, nothing else.
- Copy: plain English, short sentences, no em dashes, no superlatives, and nothing the repository
  does not back up. Numbers on the site (43 nutrients, about 14,800 foods, 600 tests, 6 languages)
  have to be checked against the code and the README when they change.
- Screenshots are real app screens inside a phone outline drawn in CSS (`.device`). Do not mock one
  up. New ones go into `img/` as WebP at 585 px wide.

## The logo files

Do not draw or edit the logo here. The source is `../assets/logo/build.mjs`; it writes every file
into `../assets/logo/` and the three icons in `img/`. After a logo change, copy the files again and
rebuild the zip:

```bash
cp ../assets/logo/opennutrition-mark*.svg ../assets/logo/opennutrition-wordmark* brand/kit/logo/
cp ../assets/logo/opennutrition-icon-* brand/kit/icons/
cd brand/kit && rm -f opennutrition-brand-kit.zip && zip -r -9 opennutrition-brand-kit.zip logo icons colors README.txt opennutrition-brand-guidelines.pdf
```

(The zip in the repository was built with Python's `zipfile`, because `zip` was not installed on
the build machine. The result is the same, with the files under `opennutrition-brand-kit/`.)

## The brand guidelines PDF

`brand/kit/opennutrition-brand-guidelines.pdf` is a 29 page A4 handbook in the same document style
as openGym's. It is not written by hand: `../scripts/brand/book.py` writes the print HTML and
`../scripts/brand/render-book.mjs` prints it with headless Chrome. From the repository root:

```bash
CHROME=/path/to/chrome \
INTER_DIR=/dir/with/the/inter/woff2/files \
PUPPETEER_FROM=/dir/whose/node_modules/has/puppeteer-core/package.json \
node scripts/brand/render-book.mjs
```

- `puppeteer-core` is not a dependency of this repository. `PUPPETEER_FROM` points at any
  `package.json` that has it installed next to it.
- `INTER_DIR` is a folder with `inter-latin-400.woff2`, `inter-latin-600.woff2` and
  `inter-latin-700.woff2`. Without it the PDF falls back to the system sans and `book.py` says so.
- `KEEP_HTML=1` leaves `brand/kit/.book.html` behind, to look at the pages in a browser.
- Version and date are at the top of `book.py` (`VERSION`, `DATE`). The header, footer and page
  numbers come from CSS `@page` margin boxes, so there is nothing to set in Chrome.

The numbers in the construction chapter are computed in `book.py` from `GEO`, a copy of the
geometry in `../assets/logo/build.mjs`. If the logo changes, change `GEO` to match, then:

```bash
python3 scripts/brand/book.py --numbers        # every derived measurement, to check
python3 scripts/brand/book.py --construction   # the two construction drawings as SVG
```

Paste the two SVGs into the Construction figure in `brand.html`, update the table under it from
`--numbers`, render the PDF again and rebuild the zip. If the page count changes, update it in
three places in `brand.html` (page head, contents column, Downloads) and in this file.

After a new PDF, rebuild the zip so it carries the new one (same layout as the `zip` command above):

```bash
python3 - <<'PY'
import os, zipfile
K = 'website/brand/kit'
with zipfile.ZipFile(K + '/opennutrition-brand-kit.zip', 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for d, _, fs in sorted(os.walk(K)):
        for f in sorted(fs):
            p = os.path.relpath(os.path.join(d, f), K)
            if not p.endswith('.zip') and not f.startswith('.'):
                z.write(os.path.join(K, p), 'opennutrition-brand-kit/' + p)
PY
```

`img/opengym-icon-512.png` is openGym's own icon, copied from the openGym website. Replace it with
a new copy if openGym's icon changes; never redraw it.

## Deploy

Copy this folder to the server's dist folder. That is the whole deploy.

```bash
rsync -a --delete website/ <server>:<dist folder>/
```

Optional nginx clean URLs, so `/docs`, `/faq`, `/brand`, `/about` and `/privacy` work too:

```nginx
location / { try_files $uri $uri.html $uri/ =404; }
```

There is no cache busting on `styles.css` and `site.js`. If a proxy or CDN in front caches them,
add a `?v=N` to the links in all six pages and bump it on every change, as opengym.ch does.
