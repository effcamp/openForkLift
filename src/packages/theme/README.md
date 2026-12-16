# @forklift/theme

The app's colours, in one place (#242). Everything the app, its Android shell, the widget, the
manifest and the printed report draw comes from here.

| File | What it holds |
|---|---|
| `palette.ts` | The raw colours: greys, the charcoal of the dark theme, the accent's yellow (the logo's too), the status colours, the print greys. **Edit this to change the colours.** |
| `themes.ts` | The roles the UI uses (`TOKENS`: `bg`, `surface`, `label-2`, `acc`, `on-acc`, `green-ink`, ...), the dark and the light theme that give every role a colour, their Increase Contrast changes, and what a person can pick on top: `BACKGROUNDS` and `ACCENTS`. Also `ALPHAS`, `PRINT` and `BOOT`. |
| `index.ts` | What code reads at run time: `colour('acc')`, `lookOf(profile)`, `accentPair(look)`, `logo`, `printVars()`, `themeHtml()`. |
| `generate.ts` | Writes the files below from the theme. |

## Changing a colour

1. Edit `palette.ts` (a new shade) and, if a role should take another colour, `themes.ts`.
2. Run `pnpm theme` from the repo root. It writes:
   - `src/apps/client/theme.css`: every role as a CSS custom property (`--label-2`), per theme,
     with `--<role>-<percent>` for the alphas in `ALPHAS` (`--shadow-55`)
   - `src/apps/android/.../res/values{,-night}/colors.xml` and `ThemeColors.java`: the accent the
     selection handles and caret use, the splash, the widget, the native views' fallbacks
   - `src/apps/client/public/manifest.json` and `capacitor.config.json`: the background colours
3. Run `pnpm --filter @forklift/theme test`: every theme is checked for contrast (text 4.5:1 on the
   page and a card, text on the accent and the status fills), and the generated files for being
   current. `pnpm check` runs `pnpm theme --check` too.

`index.html`'s boot screen takes `BOOT` at build time (`%theme.night%`, the client's
`vite.config.js`). The launcher icon's colours come from `logo` when `scripts/app-icons.mjs` runs.

## Backgrounds and accents

Settings → Look & Home offers two choices that go together in any way (a `Look`): the dark theme's
background (black, charcoal, grey) and the accent of both themes. The profile keeps them as
`themeBackground` and `themeAccent`; `lookOf()` reads them, and one this version doesn't know is the
default. The app puts them on the page root as `data-background` and `data-accent`
(`src/apps/client/lib/look.ts`), and `theme.css` has a rule for each but the default.

To add one: its colours go in `greys` or `accents` (`palette.ts`), an entry in `BACKGROUNDS` or
`ACCENTS` (`themes.ts`), its name in `components/LookRows.tsx`, then `pnpm theme`. The contrast test
checks every combination. A background and an accent must not set the same role (tested too).

What Android draws by itself (`colors.xml`: the selection handles and the caret's handle) keeps the
default accent. The logo, the launch screen and the printed report have their own colours. No
seasonal themes (#59).

## The rule

No colour of its own anywhere else in the app: a stylesheet takes a role (`var(--label-2)`, or
`color-mix(in srgb, var(--acc) 16%, transparent)` for a tint), code takes `colour()`. `pnpm check`
runs `scripts/lint-colours.mjs` (`pnpm lint:colours`), which fails on a hex, `rgb()` or `hsl()` in the client's CSS,
TypeScript and HTML. Two kinds may stay, each marked `colour-ok` with a reason on its line or the
line above: data colours (a resistance band's colour, the official Nutri-Score grades) and
functional ones (a QR code or barcode is black on white). Old Safari's plain stand-in right before a
`color-mix()` (test/color-mix-fallback.test.js) is let through too.

The set-tag and band colours in `packages/core` are data, so they are not in the theme.
