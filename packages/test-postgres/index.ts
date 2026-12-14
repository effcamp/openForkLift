// A throwaway PostgreSQL for one test run. Testcontainers starts it on a random host port and Ryuk
// removes it when the process exits, so test runs in parallel worktrees never share a database or a
// port. Needs Docker; nothing else.
//
//   import { startPostgres } from '@forklift/test-postgres'
//   const pg = await startPostgres()            // before all
//   const url = pg.url                          // postgres://test:test@localhost:<port>/test
//   await pg.stop()                             // after all (optional: Ryuk cleans up anyway)
import { PostgreSqlContainer } from '@testcontainers/postgresql'

// Match the version the stacks run (apps/gym/docker-compose.yml).
export const POSTGRES_IMAGE = process.env.TEST_POSTGRES_IMAGE ?? 'postgres:19-alpine'

export interface TestPostgres {
  url: string
  host: string
  port: number
  database: string
  username: string
  password: string
  stop: () => Promise<unknown>
}
export interface StartOptions {
  image?: string
  database?: string
  username?: string
  password?: string
}

export async function startPostgres({
  image = POSTGRES_IMAGE,
  database = 'test',
  username = 'test',
  password = 'test'
}: StartOptions = {}): Promise<TestPostgres> {
  const container = await new PostgreSqlContainer(image)
    .withDatabase(database)
    .withUsername(username)
    .withPassword(password)
    // Tests don't need durability; this makes migrations and inserts several times faster.
    .withCommand(['postgres', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'])
    .start()
  return {
    url: container.getConnectionUri(),
    host: container.getHost(),
    port: container.getPort(),
    database,
    username,
    password,
    stop: () => container.stop()
  }
}
