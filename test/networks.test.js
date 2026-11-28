import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_LOGO_PATHS, APP_LOGO_VIEWBOX } from '../src/player/app-logo.js';
import { BRAND_ICONS } from '../src/player/brand-icons.js';
import { NETWORKS } from '../src/player/networks.js';
import { SUPPORTED_SOURCES } from '../src/core/sources.js';

test('every listed network has artwork', () => {
  for (const network of NETWORKS) {
    assert.ok(BRAND_ICONS[network.platform], `no icon for ${network.platform}`);
  }
});

test('every icon is a usable 24x24 path', () => {
  for (const [platform, icon] of Object.entries(BRAND_ICONS)) {
    assert.equal(typeof icon.title, 'string');
    assert.match(icon.hex, /^#[0-9A-Fa-f]{6}$/, `${platform} hex`);
    assert.ok(icon.path.length > 20, `${platform} path looks empty`);
    assert.match(icon.path, /^M/, `${platform} path should start with a moveto`);
  }
});

test('networks are listed once each', () => {
  const platforms = NETWORKS.map((n) => n.platform);
  assert.equal(new Set(platforms).size, platforms.length);
});

test('every network opens a real https url', () => {
  for (const network of NETWORKS) {
    assert.match(network.url, /^https:\/\//, `${network.platform} url`);
  }
});

test('a network claiming a collector is a supported source', () => {
  // Catches the picker promising something the worker cannot collect.
  for (const network of NETWORKS.filter((n) => n.collector)) {
    assert.ok(
      SUPPORTED_SOURCES.includes(network.platform),
      `${network.platform} claims a collector but is not a supported source`,
    );
  }
});

test('X gets a readable colour on a dark background', () => {
  // simple-icons gives X #000000, which would be invisible on #0a0a0a.
  const x = NETWORKS.find((n) => n.platform === 'x');
  assert.ok(x.brandColor && x.brandColor !== '#000000');
});

/* ---- the app logo ------------------------------------------------------ */

test('the logo module is in step with the SVG it is generated from', () => {
  // The SVG is the source; the module is built from it. If someone edits the
  // SVG and forgets `npm run build:logo`, the pages quietly show the old art.
  const svg = readFileSync(new URL('../icons/app-logo.svg', import.meta.url), 'utf8');
  const inner = svg
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>[\s\S]*$/, '')
    .replace(/<title>[\s\S]*?<\/title>/, '')
    .trim();

  assert.equal(APP_LOGO_PATHS, inner);
  assert.equal(APP_LOGO_VIEWBOX, svg.match(/viewBox="([^"]+)"/)[1]);
});

test('the logo takes its colour from the page, not the file', () => {
  // An <img> could not do this, which is why the artwork is inlined.
  assert.ok(!/fill="(?!currentColor)/.test(APP_LOGO_PATHS));
});
