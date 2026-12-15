# HTTP API

The complete openGym HTTP API (every route of `api/server.ts`, with auth,
request/response schemas and the env-dependent behavior) is documented as a
hand-written OpenAPI 3.1 spec:

- **Spec (source of truth):** [`api/openapi.yaml`](../api/openapi.yaml)
- **Browsable (Swagger UI):** https://opengym.ch/api.html

The same operations are also tRPC procedures at `/api/trpc` (ForkLift, PLAN.md decision 12):
[`api/trpc/router.ts`](../api/trpc/router.ts) lists them, and
[`api/trpc/schemas.ts`](../api/trpc/schemas.ts) holds their Zod input schemas, every field
described; food's are in [`api/trpc/food/`](../api/trpc/food). A refused call answers with the REST route's status and message, its code in
`error.data.appCode` and any other fields in `error.data.extra`.

Lint it after changing routes:

```sh
npx --yes @redocly/cli lint api/openapi.yaml
```
