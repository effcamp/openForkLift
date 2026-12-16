# @forklift/theme

The app's colours, in one place (#242). Everything the app, its Android shell, the widget, the
manifest and the printed report draw comes from here.

| File | What it holds |
|---|---|
| `palette.ts` | The raw colours: greys, the charcoal of the dark theme, the accent's yellow, the logo's lime, the status colours, the print greys. **Edit this to change the colours.** |
| `themes.ts` | The roles the UI uses (`TOKENS`: `bg`, `surface`, `label-2`, `acc`, `on-acc`, `green-ink`, ...), and the skins: a dark and a light theme that give every role a colour, plus their Increase Contrast changes. Also `ALPHAS`, `PRINT` and `BOOT`. |
| `index.ts` | What code reads at run time: `colour('acc')`, `accentPair()`, `logo`, `printVars()`, `themeHtml()`. |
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

## A new skin

Add an entry to `SKINS` in `themes.ts` (TypeScript makes it fill every role) and run `pnpm theme`:
its CSS goes under `:root[data-skin="<name>"]`. Nothing picks a skin yet; a Settings row that sets
`data-skin` on the page root is the step after that. No seasonal skins (#59).

## The rule

No colour of its own anywhere else in the app: a stylesheet takes a role (`var(--label-2)`, or
`color-mix(in srgb, var(--acc) 16%, transparent)` for a tint), code takes `colour()`. `pnpm check`
runs `scripts/lint-colours.mjs` (`pnpm lint:colours`), which fails on a hex, `rgb()` or `hsl()` in the client's CSS,
TypeScript and HTML. Two kinds may stay, each marked `colour-ok` with a reason on its line or the
line above: data colours (a resistance band's colour, the official Nutri-Score grades) and
functional ones (a QR code or barcode is black on white). Old Safari's plain stand-in right before a
`color-mix()` (test/color-mix-fallback.test.js) is let through too.

The set-tag and band colours in `packages/core` are data, so they are not in the theme.
