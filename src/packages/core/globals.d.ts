// The globals this package may use besides the language's own: the ones every browser and Node have.
// Checked here without DOM or Node types (tsconfig.json), so anything else fails `pnpm typecheck`.
declare function setTimeout(run: () => void, ms?: number): unknown
declare function structuredClone<T>(value: T): T
declare class URL {
  constructor(url: string, base?: string)
  readonly protocol: string
  readonly hostname: string
  readonly pathname: string
  readonly href: string
  readonly username: string
  readonly password: string
}
