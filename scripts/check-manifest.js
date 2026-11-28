/**
 * Sanity-checks manifest.json without loading Chrome:
 *  - it is valid JSON and MV3
 *  - every file it references actually exists
 *  - its version matches package.json
 * Runs in CI so a broken manifest never reaches a release.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

const errors = [];
const manifest = read('manifest.json');
const pkg = read('package.json');

if (manifest.manifest_version !== 3) errors.push('manifest_version must be 3');
if (!manifest.name) errors.push('name is required');
if (manifest.version !== pkg.version) {
  errors.push(`manifest version ${manifest.version} !== package.json version ${pkg.version}`);
}

const referenced = [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  ...Object.values(manifest.icons ?? {}),
].filter(Boolean);

for (const file of referenced) {
  if (!existsSync(join(root, file))) errors.push(`manifest references missing file: ${file}`);
}

if (errors.length) {
  console.error('manifest check failed:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`manifest ok (${referenced.length} referenced files present)`);
