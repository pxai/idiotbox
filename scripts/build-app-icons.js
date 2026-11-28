/**
 * Renders icons/icon-*.png from icons/app-logo.svg.
 *
 * A one-off development tool, deliberately NOT part of `npm run build`: it
 * shells out to ImageMagick, which CI does not have and does not need. The
 * PNGs are committed, so the build and the extension never depend on it.
 *
 * Chrome's toolbar icon is raster only, and at 16px the bare logo turns to
 * mush — thin antennae and a knocked-out screen do not survive the
 * downscale. So the icons are the logo reversed out of a solid tile, which
 * keeps a readable silhouette at every size and reads on a light or dark
 * toolbar alike.
 *
 * Usage: `node scripts/build-app-icons.js`
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIZES = [16, 32, 48, 128];
const TILE = '#ec4899';
const GLYPH = '#ffffff';

try {
  execFileSync('magick', ['-version'], { stdio: 'ignore' });
} catch {
  console.error('ImageMagick (`magick`) is not installed — nothing to do.');
  console.error('The committed icons/icon-*.png are already current.');
  process.exit(1);
}

const svg = readFileSync(join(root, 'icons', 'app-logo.svg'), 'utf8');
const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1];
const [, , width, height] = viewBox.split(/\s+/).map(Number);
const artwork = svg
  .replace(/^[\s\S]*?<svg[^>]*>/, '')
  .replace(/<\/svg>[\s\S]*$/, '')
  .replace(/<title>[\s\S]*?<\/title>/, '')
  .trim();

// Inset the glyph so the tile has a margin, the way an app icon does.
const scale = 0.84;
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
<rect width="${width}" height="${height}" rx="${Math.round(width * 0.2)}" fill="${TILE}"/>
<g fill="${GLYPH}" transform="translate(${width / 2} ${height / 2 + 9}) scale(${scale}) translate(${-width / 2} ${-height / 2})">
${artwork}
</g>
</svg>`;

const scratch = mkdtempSync(join(tmpdir(), 'idiotbox-icons-'));
const badgeFile = join(scratch, 'badge.svg');
writeFileSync(badgeFile, badge);

for (const size of SIZES) {
  const out = join(root, 'icons', `icon-${size}.png`);
  execFileSync('magick', [
    '-background',
    'none',
    // Rasterize far larger than needed, then downscale: ImageMagick's SVG
    // renderer is much kinder to curves that way.
    '-density',
    '2400',
    badgeFile,
    '-filter',
    'Lanczos',
    '-resize',
    `${size}x${size}`,
    '-strip',
    out,
  ]);
  console.log(`icons/icon-${size}.png`);
}
