#!/usr/bin/env node
/* ForkLift MCP server over stdio (stdio.ts). First the exercise catalogue: the server's, when it is
   newer than the built-in one (served-catalogue.ts), before the tools load and index it. */
import { stdioConfig } from './config.ts'
import { loadServedCatalogue } from './served-catalogue.ts'

await loadServedCatalogue(stdioConfig().FORKLIFT_URL)
await import('./stdio.ts')
