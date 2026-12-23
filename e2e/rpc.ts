// A procedure's path as the app calls it, with the contract it speaks: the sync and changes to food are refused without
// (docs/API_CONTRACT.md).
import { CONTRACT } from '../src/packages/contract/breaking.ts'

export const rpcPath = (name: string): string => `/api/trpc/${name}?contract=${CONTRACT}`
