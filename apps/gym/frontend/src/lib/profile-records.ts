// The profile document as records: packages/db's own code (no dependencies), shared with the
// server so both split the document the same way. The web image copies that file to the same
// place relative to the app (apps/gym/web/Dockerfile).
export * from '../../../../../packages/db/src/records.ts'
