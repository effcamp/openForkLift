// What vite.config.js writes into the built public/sw.js. Kept here so the worker's tests can
// stamp a copy exactly the way a build does.

// Code that is split off and loaded on demand (the photo and video ingest, the QR reader, the
// exercise steps and descriptions) is small, and offline it was simply missing until the page had
// needed it once with a network: the first photo after an update, added at the gym, failed.

/** The built files the worker fetches at install besides what index.html names: every chunk and
 *  stylesheet, as './assets/…' the way index.html writes them. */
export function lazyAssets(bundle) {
  return Object.keys(bundle).filter(file => /\.(?:js|css)$/.test(file)).map(file => './' + file).sort()
}

/** The worker with its build stamp and its list in place of the two placeholders. */
export function stampSw(source, { stamp, lazy = [] }) {
  return source
    .replace('__BUILD__', () => stamp)
    .replace("'__LAZY__'", () => JSON.stringify(JSON.stringify(lazy)))
}
