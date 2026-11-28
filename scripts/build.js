/**
 * Build = produce an extension you can actually load in Chrome.
 *
 * There is no bundler: Chrome loads the ES modules as-is, so "building" means
 * staging exactly the shipped files and zipping them.
 *
 *   dist/idiotbox/            <- chrome://extensions -> Load unpacked -> this folder
 *   dist/idiotbox-<ver>.zip   <- same thing zipped, for sharing or the Web Store
 */
import { rmSync, mkdirSync, cpSync, readFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, relative } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const SHIPPED = ['manifest.json', 'src', 'icons'];

const dist = join(root, 'dist');
const outDir = join(dist, 'idiotbox');
const zipName = `idiotbox-${pkg.version}.zip`;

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

// 3. Zip it, so the build output is also shareable/uploadable.
let zipped = false;
try {
  execFileSync('zip', ['-q', '-r', join('..', zipName), '.'], { cwd: outDir });
  zipped = true;
} catch {
  console.warn('warning: `zip` not available, skipping the .zip (the unpacked folder is fine)');
}

const kb = (p) => `${Math.max(1, Math.round(statSync(p).size / 1024))} KB`;

console.log(`\nidiotbox ${pkg.version} built`);
console.log(`  unpacked: ${relative(root, outDir)}/`);
if (zipped) console.log(`  zip:      ${relative(root, join(dist, zipName))} (${kb(join(dist, zipName))})`);
console.log('\nTry it in Chrome:');
console.log('  1. open chrome://extensions');
console.log('  2. turn on Developer mode (top right)');
console.log(`  3. Load unpacked -> ${outDir}`);
console.log('  4. click the Idiotbox toolbar icon -> Launch Idiotbox\n');
