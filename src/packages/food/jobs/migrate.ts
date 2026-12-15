// Apply pending migrations from ./migrations. Safe to run repeatedly.
import { openDb } from './import/lib'

const { close } = await openDb()
await close()
console.log('migrations applied')
