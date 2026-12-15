#!/usr/bin/env node
// Works out the next release from git: the highest vX.Y.Z tag, bumped by the
// Conventional Commits since then (`!` or BREAKING CHANGE → major, feat → minor, and patch for the
// other types that change what runs: fix, perf, refactor, build, revert and dependency updates).
// Nothing is stored in the repo: the tag is the version (PLAN.md, Versioning).
//
//   node scripts/release-version.mjs [--prerelease rc.7] [--notes notes.md] [--ref HEAD]
//
// Prints key=value lines (and appends them to $GITHUB_OUTPUT in Actions):
//   release=true|false  version=1.4.0  tag=v1.4.0  version_code=1004000  previous=v1.3.2
// release=false means nothing that runs has changed since the last tag (docs, tests, CI, chores).
// --prerelease makes a test version (1.4.0-rc.7) that never counts as "the last release".

import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const STABLE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const HEADER = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/;

export function parseCommit({ sha, subject, body = '' }) {
  const m = HEADER.exec(subject.trim());
  if (!m) return { sha, subject, type: null, scope: null, breaking: false, description: subject };
  const [, type, scope = null, bang, description] = m;
  const breaking = Boolean(bang) || /^BREAKING[ -]CHANGE:/m.test(body);
  return { sha, subject, type: type.toLowerCase(), scope, breaking, description };
}

// Types that change what runs without being a feature. A dependency update (`chore(deps)`, Dependabot's
// title) counts too, or a security fix in a package would wait for the next fix of our own.
const PATCH = new Set(['fix', 'perf', 'refactor', 'build', 'revert']);
const ships = (c) => PATCH.has(c.type) || (c.type === 'chore' && /^deps\b/.test(c.scope ?? ''));

/** 'major' | 'minor' | 'patch' | null for a list of parsed commits. */
export function bumpLevel(commits) {
  if (commits.some((c) => c.breaking)) return 'major';
  if (commits.some((c) => c.type === 'feat')) return 'minor';
  if (commits.some(ships)) return 'patch';
  return null;
}

export function bump([major, minor, patch], level) {
  if (level === 'major') return [major + 1, 0, 0];
  if (level === 'minor') return [major, minor + 1, 0];
  if (level === 'patch') return [major, minor, patch + 1];
  throw new Error(`unknown bump level: ${level}`);
}

/** Android versionCode: must rise with every release, so derive it from the version. Until 0.6.0 it was
 *  major*10000 + minor*100 + patch, which stopped at 0.99; every number from this one is higher.
 *  Android's limit is 2100000000. */
export function versionCode([major, minor, patch]) {
  if (major > 2099 || minor > 999 || patch > 999) throw new Error(`minor and patch must stay below 1000 and major below 2100 for versionCode (${major}.${minor}.${patch})`);
  return major * 1_000_000 + minor * 1000 + patch;
}

/** Highest vX.Y.Z among the tags (pre-release tags like v1.0.0-rc.1 are ignored). */
export function latestStableTag(tags) {
  let best = null;
  for (const tag of tags) {
    const m = STABLE_TAG.exec(tag.trim());
    if (!m) continue;
    const v = m.slice(1).map(Number);
    if (!best || compare(v, best.v) > 0) best = { tag: tag.trim(), v };
  }
  return best;
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

const SECTIONS = [
  ['Breaking changes', (c) => c.breaking],
  ['Features', (c) => !c.breaking && c.type === 'feat'],
  ['Fixes', (c) => !c.breaking && c.type === 'fix'],
  ['Performance', (c) => !c.breaking && c.type === 'perf'],
  ['Under the hood', (c) => !c.breaking && ships(c) && c.type !== 'fix' && c.type !== 'perf'],
];

export function renderNotes(commits, { repoUrl } = {}) {
  const out = [];
  for (const [title, pick] of SECTIONS) {
    const items = commits.filter(pick);
    if (!items.length) continue;
    out.push(`### ${title}`, '');
    for (const c of items) {
      const scope = c.scope ? `**${c.scope}:** ` : '';
      const short = c.sha.slice(0, 7);
      const link = repoUrl ? `[${short}](${repoUrl}/commit/${c.sha})` : short;
      out.push(`- ${scope}${c.description} (${link})`);
    }
    out.push('');
  }
  return out.length ? out.join('\n') : 'No user-facing changes.\n';
}

/** Everything the release workflow needs, from tags and commit lists (no git calls). */
export function planRelease({ tags, commits, prerelease = null }) {
  const last = latestStableTag(tags);
  const parsed = commits.map(parseCommit);
  const level = bumpLevel(parsed);
  if (!level) return { release: false, previous: last?.tag ?? '', commits: parsed };
  const next = bump(last?.v ?? [0, 0, 0], level);
  const core = next.join('.');
  const version = prerelease ? `${core}-${prerelease}` : core;
  return {
    release: true,
    version,
    tag: `v${version}`,
    version_code: versionCode(next),
    previous: last?.tag ?? '',
    commits: parsed,
  };
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function readCommits(range) {
  const raw = git('log', '--no-merges', '--format=%H%x1f%s%x1f%b%x1e', range);
  return raw
    .split('\x1e')
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map((r) => {
      const [sha, subject, body] = r.split('\x1f');
      return { sha, subject, body };
    });
}

function main(argv) {
  const opt = { ref: 'HEAD', prerelease: null, notes: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--prerelease') opt.prerelease = argv[++i];
    else if (a === '--notes') opt.notes = argv[++i];
    else if (a === '--ref') opt.ref = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  if (opt.prerelease && !/^[0-9A-Za-z.-]+$/.test(opt.prerelease)) throw new Error(`bad --prerelease: ${opt.prerelease}`);

  // All tags, not just those merged into ref: release tags sit on `release`'s merge commits, which
  // `main` never contains. `last..ref` still skips everything the last release shipped.
  const tags = git('tag', '--list', 'v*').split('\n').filter(Boolean);
  const last = latestStableTag(tags);
  const commits = readCommits(last ? `${last.tag}..${opt.ref}` : opt.ref);
  const plan = planRelease({ tags, commits, prerelease: opt.prerelease });

  const server = process.env.GITHUB_SERVER_URL;
  const repo = process.env.GITHUB_REPOSITORY;
  if (opt.notes) writeFileSync(opt.notes, renderNotes(plan.commits, { repoUrl: server && repo ? `${server}/${repo}` : null }));

  const fields = plan.release
    ? { release: true, version: plan.version, tag: plan.tag, version_code: plan.version_code, previous: plan.previous }
    : { release: false, previous: plan.previous };
  const lines = Object.entries(fields).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  process.stdout.write(lines);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
