// The part of pg 8 (no types of its own) that fresh-db.ts uses.
declare module 'pg' {
  export class Client {
    constructor(config: { connectionString: string })
    connect(): Promise<void>
    query(sql: string): Promise<{ rows: Record<string, unknown>[] }>
    end(): Promise<void>
  }
  const pg: { Client: typeof Client }
  export default pg
}
