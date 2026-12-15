// The profile document as records: src/packages/db's own code (no dependencies), shared with the
// server so both split the document the same way. The web image copies that file to the same
// place relative to the app (deploy/docker/web.Dockerfile).
export * from '@forklift/db/records'
