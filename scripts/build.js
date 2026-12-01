/**
 * Build = produce an extension you can actually load in Chrome.
 *
 * There is no bundler: Chrome loads the ES modules as-is, so "building" means
 * staging exactly the shipped files and zipping them.
 *
 *   dist/idiotbox/            <- chrome://extensions -> Load unpacked -> this folder
 *   dist/idiotbox-<ver>.zip   <- same thing zipped, for sharing or the Web Store
 */
import { rmSync, mkdirSync, cpSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, relative } from 'node:path';
import { firstParentCount, releaseVersion } from './version.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// The shipped version: major.minor from package.json, patch counted from
// git, so every merge to master is a version the Web Store will accept.
// See scripts/version.js. Outside a git checkout it is major.minor.0.
const version = releaseVersion(pkg.version, firstParentCount(root));

const SHIPPED = ['manifest.json', 'src', 'icons'];

const dist = join(root, 'dist');
const outDir = join(dist, 'idiotbox');
const zipName = `idiotbox-${version}.zip`;

// 1. Refuse to build something Chrome will reject.
execFileSync(process.execPath, [join(root, 'scripts', 'check-manifest.js')], { stdio: 'inherit' });

// 2. Stage only the shipped files.
rmSync(dist, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

for (const entry of SHIPPED) {
  const from = join(root, entry);
  if (!existsSync(from)) throw new Error(`cannot build: missing ${entry}`);
  cpSync(from, join(outDir, entry), { recursive: true });
}

// The staged manifest carries the counted version; the source one keeps
// the hand-set base, so the repo does not change on every build.
const stagedManifest = join(outDir, 'manifest.json');
const manifest = JSON.parse(readFileSync(stagedManifest, 'utf8'));
manifest.version = version;
writeFileSync(stagedManifest, `${JSON.stringify(manifest, null, 2)}\n`);

// 3. Zip it, so the build output is also shareable/uploadable.
let zipped = false;
try {
  execFileSync('zip', ['-q', '-r', join('..', zipName), '.'], { cwd: outDir });
  zipped = true;
} catch {
  console.warn('warning: `zip` not available, skipping the .zip (the unpacked folder is fine)');
}

const kb = (p) => `${Math.max(1, Math.round(statSync(p).size / 1024))} KB`;

console.log(`\nidiotbox ${version} built`);
console.log(`  unpacked: ${relative(root, outDir)}/`);
if (zipped) console.log(`  zip:      ${relative(root, join(dist, zipName))} (${kb(join(dist, zipName))})`);
console.log('\nTry it in Chrome:');
console.log('  1. open chrome://extensions');
console.log('  2. turn on Developer mode (top right)');
console.log(`  3. Load unpacked -> ${outDir}`);
console.log('  4. click the Idiotbox toolbar icon -> Launch Idiotbox\n');
