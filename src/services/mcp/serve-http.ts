/* The container's command (deploy/docker/mcp.Dockerfile): the MCP server over HTTPS (http.ts).
   First the exercise catalogue: the api's, when it is newer than the built-in one
   (served-catalogue.ts), before the tools load and index it. */
import { orExit } from '@forklift/env'
import { readHttpConfig } from './config.ts'
import { loadServedCatalogue } from './served-catalogue.ts'

const config = orExit(() => readHttpConfig())
await loadServedCatalogue(config.FORKLIFT_API_URL)
const { listen } = await import('./http.ts')
listen(config)
