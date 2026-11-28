/**
 * "Build" = stage the loadable extension into dist/. There is no bundler:
 * Chrome loads the ES modules as-is. CI uploads dist/ as the artifact.
 */
import { rmSync, mkdirSync, cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

for (const entry of ['manifest.json', 'src', 'icons']) {
  cpSync(join(root, entry), join(dist, entry), { recursive: true });
}

console.log('built -> dist/ (load unpacked, or zip for the Web Store)');
