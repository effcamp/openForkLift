#!/usr/bin/env node
// The root `preinstall`: this repo installs with pnpm only (one workspace, one pnpm-lock.yaml).
// npm already refuses through `devEngines` in every package.json; this also stops yarn and bun,
// which don't read devEngines. Plain Node, no dependencies.

const agent = process.env.npm_config_user_agent ?? ''
if (!agent.startsWith('pnpm/')) {
  const used = agent.split(' ')[0] || 'another package manager'
  console.error(`\nThis repo uses pnpm, not ${used}. Run \`pnpm install\` from the repo root.`)
  console.error('No pnpm yet? `npm install -g pnpm`, then pnpm switches itself to the version in')
  console.error('package.json\'s packageManager field. See docs/DEV_ENVIRONMENT.md.\n')
  process.exit(1)
}
