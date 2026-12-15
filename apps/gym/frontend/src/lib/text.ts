// What String() made of a value that should be text but may not be: a number in an odd backup,
// a boolean, an object a hand-edited file put there. The same text String() always gave
// ('[object Object]' included), for code that compares or shows it as it always did.

export const textOf = (v: unknown): string => String(v)
