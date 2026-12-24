/* Food writes that are shown before they are saved: one call answers a preview with a `save_key`, and
   the same call with that key saves it. The key ends in a mark of what was asked and the server's
   digest of what it would store, so a save that asks for something else is refused, and so is one
   whose food or recipe was edited since. The whole key is the write's retry key on the server: a save
   sent twice (its answer lost on the way) is done once. */
import crypto from 'node:crypto'
import { z } from 'zod'
import { McpError } from './api-client.ts'

export const fail = (message: string) => new McpError('EINVAL', message)

export const saveKeyArg = () =>
  z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('The key from the preview the user agreed to, with everything else as it was. Never make one up.')

const markOf = (what: unknown) =>
  crypto.createHash('sha256').update(JSON.stringify(what)).digest('base64url').slice(0, 16)

/** The key a preview of `what` answers; `more` goes in front, for what the save has to know again. */
export const saveKeyOf = (what: unknown, digest: string, ...more: string[]) =>
  [crypto.randomBytes(9).toString('base64url'), ...more, markOf(what), digest].join('.')

/** The digest in a key, once it is the key of a preview of `what`. */
export function digestIn(key: string, what: unknown, tool: string): string {
  const [digest, asked] = key.split('.').reverse()
  if (!digest || asked !== markOf(what))
    throw fail(
      `this is not what that preview showed, so this call saved nothing: call ${tool} without save_key for a new preview`
    )
  return digest
}

/** A save's answer, or a refusal that says what to do when something in it changed since the preview. */
export async function asPreviewed<T>(tool: string, save: Promise<T>): Promise<T> {
  try {
    return await save
  } catch (e) {
    if (e instanceof McpError && e.status === 409 && /has changed since/.test(e.message))
      throw fail(`${e.message} the preview, so nothing was saved: call ${tool} without save_key for a new one`)
    throw e
  }
}
