import { defineConfig } from 'drizzle-kit'

// `pnpm db:generate` writes a new migration from the schema. Migrations only roll forward: a bad
// one is fixed by the next, never edited or reverted (PLAN.md, Development practices).
export default defineConfig({
  dialect: 'postgresql',
  schema: './schema.ts',
  out: './migrations',
  schemaFilter: ['core', 'gym', 'health'],
  // Beside nutrition's own drizzle.__drizzle_migrations, in the same database.
  migrations: { table: 'forklift_migrations', schema: 'drizzle' }
})
