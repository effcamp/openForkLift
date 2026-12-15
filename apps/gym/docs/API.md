# HTTP API

What the app and the MCP server call are tRPC procedures at `/api/trpc`:
[`api/trpc/router.ts`](../api/trpc/router.ts) lists them, and
[`api/trpc/schemas.ts`](../api/trpc/schemas.ts) holds their Zod input schemas, every field
described; food's are in [`api/trpc/food/`](../api/trpc/food). A refused call answers with its
status and message, its code in `error.data.appCode` and any other fields in `error.data.extra`.

The few REST routes (sign-in and sign-up, the password change, the assistants' OAuth sign-in,
photos and videos, the food export, the health check and Android's nudge check) are described in a
hand-written OpenAPI 3.1 spec, [`api/openapi.yaml`](../api/openapi.yaml), which
`test/openapi-routes.test.js` keeps in step with `api/server.ts`.
