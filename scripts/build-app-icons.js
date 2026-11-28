/**
 * Renders icons/icon-*.png from icons/app-logo.svg.
 *
 * A one-off development tool, deliberately NOT part of `npm run build`: it
 * shells out to ImageMagick, which CI does not have and does not need. The
 * PNGs are committed, so the build and the extension never depend on it.
 *
 * Chrome's icons are raster only, and one treatment does not fit every size:
 *
 *   - 48 and 128 are the extension page and the install dialog, where the
 *     logo reversed out of a solid tile reads as an app icon.
 *   - 16 and 32 are the toolbar button, where that same tile turns to mush:
 *     green tile, white outline, green screen and white dots is four
 *     alternating bands inside sixteen pixels. There the logo is drawn as a
 *     plain silhouette on transparency, trimmed to fill the square, which
 *     stays legible on a light or dark toolbar alike.
 *
 * Usage: `node scripts/build-app-icons.js`
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Toolbar sizes get the silhouette; the larger sizes get the tile. */
const TOOLBAR_SIZES = [16, 32];
const TILE_SIZES = [48, 128];
const TILE = '#238636';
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

const plain = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="${TILE}">
${artwork}
</svg>`;

const scratch = mkdtempSync(join(tmpdir(), 'idiotbox-icons-'));
const badgeFile = join(scratch, 'badge.svg');
const plainFile = join(scratch, 'plain.svg');
writeFileSync(badgeFile, badge);
writeFileSync(plainFile, plain);

/**
 * Rasterize far larger than needed, then downscale: ImageMagick's SVG
 * renderer is much kinder to curves that way.
 */
function render(file, size, { trim = false } = {}) {
  const out = join(root, 'icons', `icon-${size}.png`);
  execFileSync('magick', [
    '-background',
    'none',
    '-density',
    '2400',
    file,
    // The artwork has margin built in. The tile wants it; the toolbar
    // silhouette needs every pixel of a 16px square.
    ...(trim ? ['-trim', '+repage'] : []),
    '-filter',
    'Lanczos',
    '-resize',
    `${size}x${size}`,
    '-background',
    'none',
    '-gravity',
    'center',
    '-extent',
    `${size}x${size}`,
    '-strip',
    out,
  ]);
  console.log(`icons/icon-${size}.png`);
}

for (const size of TOOLBAR_SIZES) render(plainFile, size, { trim: true });
for (const size of TILE_SIZES) render(badgeFile, size);
