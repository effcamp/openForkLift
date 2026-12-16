#!/usr/bin/env node
// Deletes old image versions from GHCR, which otherwise keeps every one for good (docs/RELEASES.md, "Old images").
// Kept for each image: the latest release, the one before it (to roll back to), :stable, and anything
// newer than the latest release (a release or a test run still on its way). The rest goes: older
// releases, old -rc images and the untagged leftovers of :stable's earlier places.
//
//   GH_TOKEN=... node scripts/clean-images.mjs [--delete]     without --delete it only says what would go
//
// It plans every image before it deletes anything, and stops if :stable isn't the latest release.

import { pathToFileURL } from 'node:url';

const IMAGES = ['gym-api', 'gym-web', 'gym-mcp'];
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-rc\.\d+)?$/;

const parts = (version) => VERSION.exec(version).slice(1, 4).map(Number);

/** Orders X.Y.Z numbers; an -rc counts as the version it leads up to. */
export function compare(a, b) {
  const [x, y] = [parts(a), parts(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The two newest releases, newest first, from GitHub's releases (drafts and test releases don't count). */
export function keptReleases(releases) {
  const versions = releases
    .filter((r) => !r.draft && !r.prerelease)
    .map((r) => r.tag_name.replace(/^v/, ''))
    .filter((v) => VERSION.test(v) && !v.includes('-'));
  return versions.sort((a, b) => compare(b, a)).slice(0, 2);
}

/** Splits a package's versions into { keep, remove }.
 *  versions: [{ id, digest, tags }]; kept: from keptReleases;
 *  children: digest -> digests inside it (an index, like :stable, is a wrapper: without the manifest
 *  it points at, it can't be pulled). */
export function plan(versions, kept, children) {
  const [latest] = kept;
  if (!latest) throw new Error('No release found: nothing is safe to delete.');
  const byTag = (tag) => versions.find((v) => v.tags.includes(tag));
  for (const tag of [...kept, 'stable']) if (!byTag(tag)) throw new Error(`:${tag} is not there.`);

  const stable = byTag('stable');
  const newest = byTag(latest);
  if (stable !== newest && !children(stable.digest).includes(newest.digest)) {
    throw new Error(`:stable is not ${latest}, the latest release. Did a release stop halfway?`);
  }

  const wanted = (tag) => !VERSION.test(tag) || kept.includes(tag) || compare(tag, latest) > 0;
  const digests = new Set();
  for (const v of versions.filter((x) => x.tags.some(wanted))) {
    digests.add(v.digest);
    for (const child of children(v.digest)) digests.add(child);
  }
  return {
    keep: versions.filter((v) => digests.has(v.digest)),
    remove: versions.filter((v) => !digests.has(v.digest)),
  };
}

export async function github(path, method = 'GET') {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

export async function all(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await github(`${path}?per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

/** The digests each of these manifests points at. The images are public, so this reads them as anyone can. */
async function readChildren(image, digests) {
  const { token } = await (await fetch(`https://ghcr.io/token?scope=repository:${image}:pull`)).json();
  const types = ['oci.image.index.v1', 'oci.image.manifest.v1', 'docker.distribution.manifest.list.v2', 'docker.distribution.manifest.v2'];
  const found = new Map();
  for (const digest of digests) {
    const res = await fetch(`https://ghcr.io/v2/${image}/manifests/${digest}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: types.map((t) => `application/vnd.${t}+json`).join(', ') },
    });
    if (!res.ok) throw new Error(`${image}@${digest}: ${res.status}`);
    found.set(digest, ((await res.json()).manifests ?? []).map((m) => m.digest));
  }
  return found;
}

async function main() {
  const really = process.argv.includes('--delete');
  const [owner] = process.env.GITHUB_REPOSITORY.split('/');
  const kept = keptReleases(await all(`/repos/${process.env.GITHUB_REPOSITORY}/releases`));

  const plans = [];
  for (const name of IMAGES) {
    const path = `/users/${owner}/packages/container/forklift-${name}/versions`;
    const versions = (await all(path)).map((v) => ({ id: v.id, digest: v.name, tags: v.metadata.container.tags }));
    const children = await readChildren(`${owner}/forklift-${name}`.toLowerCase(), versions.filter((v) => v.tags.length).map((v) => v.digest));
    plans.push({ name, path, ...plan(versions, kept, (digest) => children.get(digest) ?? []) });
  }

  const label = (v) => v.tags.join(', ') || `untagged ${v.digest.slice(7, 19)}`;
  for (const { name, path, keep, remove } of plans) {
    console.log(`${name}: keeps ${keep.map(label).join(' | ')}`);
    console.log(`${name}: ${really ? 'deletes' : 'would delete'} ${remove.length}: ${remove.map(label).join(' | ') || 'nothing'}`);
    if (really) for (const v of remove) await github(`${path}/${v.id}`, 'DELETE');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
