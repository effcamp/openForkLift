#!/usr/bin/env node
// Deletes the APKs of old releases from GitHub (docs/RELEASES.md, "Old APKs"): about 26 MB for nearly every
// merge. Kept: the five newest releases that have one, and any test release newer than the latest
// release. The releases themselves stay, with their notes and android.json.
//
//   GH_TOKEN=... GITHUB_REPOSITORY=owner/repo node scripts/clean-apks.mjs [--delete]
//                                                  without --delete it only says what would go

import { pathToFileURL } from 'node:url';
import { all, compare, github } from './clean-images.mjs';

const KEEP = 5;
const isApk = (asset) => /\.apk(\.sha256)?$/.test(asset.name);
const version = (r) => r.tag_name.replace(/^v/, '');

/** Splits the releases that have an APK into { keep, remove }, newest first.
 *  A release without one of its own (nothing changed in the app) points phones at the last one before it,
 *  so the newest APK is always in use, however many releases came after it. */
export function plan(releases) {
  const withApk = releases
    .filter((r) => !r.draft && /^v\d+\.\d+\.\d+(-rc\.\d+)?$/.test(r.tag_name) && r.assets.some(isApk))
    .sort((a, b) => compare(version(b), version(a)));
  const kept = withApk.filter((r) => !r.prerelease).slice(0, KEEP);
  if (!kept.length) throw new Error('No release with an APK found: nothing is safe to delete.');
  const keeps = (r) => kept.includes(r) || (r.prerelease && compare(version(r), version(kept[0])) > 0);
  return { keep: withApk.filter(keeps), remove: withApk.filter((r) => !keeps(r)) };
}

async function main() {
  const really = process.argv.includes('--delete');
  const repo = `/repos/${process.env.GITHUB_REPOSITORY}`;
  const { keep, remove } = plan(await all(`${repo}/releases`));
  const tags = (releases) => releases.map((r) => r.tag_name).join(' | ') || 'nothing';
  const assets = remove.flatMap((r) => r.assets.filter(isApk));
  console.log(`APKs: keeps ${tags(keep)}`);
  console.log(`APKs: ${really ? 'deletes' : 'would delete'} ${remove.length} (${Math.round(assets.reduce((n, a) => n + a.size, 0) / 1e6)} MB): ${tags(remove)}`);
  if (really) for (const a of assets) await github(`${repo}/releases/assets/${a.id}`, 'DELETE');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
