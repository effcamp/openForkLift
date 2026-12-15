#!/usr/bin/env node
// What a release says about the Android app (docs/RELEASES.md, "The APK"). Every GitHub Release carries
// android.json, the app that goes with that server version:
//   { version, versionCode, url, sha256, size, source }
// The app in the phone reads the one of the version its server runs (lib/app-update.ts). A release that
// changes nothing in the app gets no APK of its own: its android.json is the last release's, so
// phones have nothing to update to.
//
//   node scripts/app-release.mjs source                  prints the fingerprint of the app's code
//   node scripts/app-release.mjs same <android.json> <source>    exit 0 when that app has this fingerprint
//   node scripts/app-release.mjs info --apk <file> --version X --code N --url URL --source S
//                                                        prints the android.json for a new APK
//
// The fingerprint covers what ends up in the APK: the built page (built with a fixed version, so the
// number alone is no change), the Android project's own files and the Capacitor plugins' versions.
// A server change, a test or a comment leaves it as it was.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = join(root, 'src/apps/client');

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** The files of `git ls-tree -r` that end up in an APK: no tests, no notes, and not the file
 *  `cap sync` rewrites with the paths of whichever machine ran it. */
export function shipped(lines) {
  return lines.filter((l) => l && !/\/src\/(test\w*|androidTest|debug|play|fdroid)\/|\.md$|\.gitignore$|capacitor\.settings\.gradle$/.test(l.split('\t')[1] ?? ''));
}

/** One fingerprint from [name, hash] pairs, whatever order they come in. */
export function fingerprint(parts) {
  return sha256(parts.map(([name, hash]) => `${name} ${hash}`).sort().join('\n')).slice(0, 32);
}

/** Every file under `dir` with its hash. */
function hashDir(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .map((f) => [`page/${relative(dir, f)}`, sha256(readFileSync(f))]);
}

/** The native code that comes from npm: the Capacitor plugins and Capacitor itself. */
function plugins() {
  const pkg = JSON.parse(readFileSync(join(client, 'package.json'), 'utf8'));
  return Object.keys({ ...pkg.dependencies, '@capacitor/android': '' })
    .map((name) => [name, join(client, 'node_modules', name, 'package.json')])
    .filter(([, file]) => existsSync(file))
    .map(([name, file]) => [name, JSON.parse(readFileSync(file, 'utf8'))])
    .filter(([name, p]) => p.capacitor || name.startsWith('@capacitor/'))
    .map(([name, p]) => [`plugin/${name}`, p.version]);
}

export function source() {
  const out = mkdtempSync(join(tmpdir(), 'forklift-app-'));
  try {
    execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], {
      cwd: client,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, VITE_MOBILE: '1', APP_BUILD: 'fingerprint' },
    });
    const native = execFileSync('git', ['ls-tree', '-r', 'HEAD', 'src/apps/android', 'src/apps/client/capacitor.config.json'], { cwd: root, encoding: 'utf8' });
    return fingerprint([...hashDir(out), ...plugins(), ...shipped(native.split('\n')).map((l) => [l.split('\t')[1], l.split(/\s/)[2]])]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** Whether `info`, an earlier release's android.json, is the app with this fingerprint. */
export const same = (info, print) => Boolean(print) && info?.source === print && Boolean(info.url) && Boolean(info.sha256);

export function info({ apk, version, code, url, source: print }) {
  const data = readFileSync(apk);
  const versionCode = Number(code);
  if (!version || !Number.isSafeInteger(versionCode) || versionCode < 1) throw new Error(`bad version or code: ${version}, ${code}`);
  return { version, versionCode, url: `${url}/${basename(apk)}`, sha256: sha256(data), size: data.length, source: print };
}

function main([command, ...args]) {
  if (command === 'source') return console.log(source());
  if (command === 'same') {
    const [file, print] = args;
    let was = null;
    try { was = JSON.parse(readFileSync(file, 'utf8')); } catch { /* a release from before android.json */ }
    if (!same(was, print)) process.exitCode = 1;
    return;
  }
  if (command === 'info') {
    const opt = {};
    for (let i = 0; i < args.length; i += 2) opt[args[i].replace(/^--/, '')] = args[i + 1];
    return console.log(JSON.stringify(info(opt), null, 2));
  }
  throw new Error('use: source | same <android.json> <source> | info --apk … --version … --code … --url … --source …');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
