// Types for index.js, for the TypeScript packages that use it.
export declare const POSTGRES_IMAGE: string
export interface TestPostgres {
  url: string
  host: string
  port: number
  database: string
  username: string
  password: string
  stop: () => Promise<unknown>
}
export declare function startPostgres(opts?: {
  image?: string
  database?: string
  username?: string
  password?: string
}): Promise<TestPostgres>
