/* What a tool is: its name, what the assistant reads about it, the zod shape of its arguments, and
   the handler that answers them. The write tools take a context too, which the tests fill in. */
import type { z, ZodRawShape } from 'zod'
import type { FetchImpl } from './api-client.ts'
import type { StdioConfig } from './config.ts'

export interface ToolContext {
  env?: StdioConfig
  fetchImpl?: FetchImpl | undefined
}
export interface Tool<S extends ZodRawShape = ZodRawShape, R = unknown> {
  name: string
  description: string
  schema: S
  // A method, so a tool with its own arguments still counts as a Tool in a list of them; it
  // uses no `this`, so it can be passed around on its own.
  // oxlint-disable-next-line typescript/no-invalid-void-type -- `this: void` is what says so
  handler(this: void, params: z.infer<z.ZodObject<S>>, ctx?: ToolContext): R
}
/** A tool, its handler's arguments typed by its schema. */
export const defineTool = <S extends ZodRawShape, R>(tool: Tool<S, R>): Tool<S, R> => tool
