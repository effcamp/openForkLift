// Runs once, when the stack is up and before any test. On a new database two specs start together, and
// one would sign in while the other is still making the owner.
import { request, type FullConfig } from '@playwright/test'
import { makeOwner } from './device.ts'

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL
  const context = await request.newContext({ baseURL })
  await makeOwner(context, baseURL)
  await context.dispose()
}
