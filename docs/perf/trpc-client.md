# Benchmark: the app's account side over tRPC and TanStack Query (#194, #196 and the start-up calls)

2026-12-15, before = `32b508d26` (main), after = the branch of the last of the three. Same dev VM,
`scripts/bench.mjs` (medians), a production build for the sizes and the request counts. The food
screens and the gym records still use REST in both.

| API requests | Before | After |
|---|---:|---:|
| Start, with an account on the device | 6 | 5 (config and the profile in one batch) |
| Start, right after signing in | 6 | 6 |
| Settings → Account | 1 | 1 |
| Settings → API tokens | 1 | 1 |
| Use your subscription, after API tokens | 2 | 1 (the token list is kept) |
| Signed-in devices, opened again within a few seconds | 1 | 0 |

| What | Before | After |
|---|---:|---:|
| JavaScript loaded at start | 2,582.7 KB, 614.5 KB gzip | 2,652.0 KB, 635.5 KB gzip |
| Type check, gym frontend | 1.22 s | 1.65 s |
| Type check, everything | 2.07 s | 3.20 s |
| Lint | 5.0 s | 6.3 s |
| Web build | 0.85 s | 0.88 s |
| Gym frontend tests | 81.6 s (7,618 at #194) | 66.9 s (7,622) |

The 21 KB are the tRPC client and TanStack Query, and this side of the app alone does not earn them
back: the food screens, with several reads each, are where batching should. Type checks are slower
because the frontend now reads the API's types. The tests are not faster because of this change: the
API's and nutrition's, which it does not touch, ran 35 to 50 % faster too, so the VM was quieter.
