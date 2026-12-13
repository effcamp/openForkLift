// The on-phone build (local/README.md): the app without a server, set when the screens are
// exported for the Android app. Everything else compiles this to `false` and drops the branches.
export const IS_LOCAL = process.env.NEXT_PUBLIC_ON_LOCAL === '1'
