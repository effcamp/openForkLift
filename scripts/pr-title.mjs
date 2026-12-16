#!/usr/bin/env node
// Checks that a pull request's title is a Conventional Commit (.github/workflows/pr-title.yml). The PR
// is squash-merged under its title, and the release works out its version and notes from that
// (release-version.mjs): a title it can't read would merge without a release.
//
//   PR_TITLE='feat(food): …' node scripts/pr-title.mjs     # or the title as the argument
import { pathToFileURL } from 'node:url'

export const TYPES = ['feat', 'fix', 'perf', 'refactor', 'build', 'revert', 'docs', 'test', 'ci', 'chore']

const TITLE = /^([a-z]+)(?:\([a-z0-9-]+\))?!?: \S/

/** What is wrong with the title, or null when it is fine. */
export function titleProblem(title) {
  const m = TITLE.exec(title)
  if (!m) return 'it must look like `type: what changes` or `type(scope): what changes`, in lower case up to the colon'
  if (!TYPES.includes(m[1])) return `\`${m[1]}\` is not a type we use`
  return null
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const title = process.argv[2] ?? process.env.PR_TITLE ?? ''
  const problem = titleProblem(title)
  if (problem) {
    console.error(`The pull request's title is not a Conventional Commit: ${problem}.`)
    console.error(`  title: ${JSON.stringify(title)}`)
    console.error(`  types: ${TYPES.join(', ')}`)
    console.error('  e.g.   feat(food): swipe between days')
    console.error('Edit the title on GitHub; this check then runs again by itself.')
    process.exit(1)
  }
  console.log(`OK: ${JSON.stringify(title)}`)
}
