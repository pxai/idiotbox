/**
 * The settings page.
 *
 * Everything here is a view over `resolveSettings`: the page writes what was
 * typed, reads back what survived validation, and shows that. So a value the
 * rules clamped is visibly clamped, rather than the page claiming a number
 * the channel is not using.
 */
import { chromeStorage } from '../storage.js';
import { SUPPORTED_SOURCES } from '../core/sources.js';
import {
  DEFAULT_SETTINGS,
  LIMITS,
  MAX_SUBREDDITS,
  SETTINGS_KEY,
  parseSubreddits,
  resolveSettings,
} from '../core/settings.js';
import { appLogo } from '../player/app-logo.js';

const SOURCE_LABELS = { x: 'X', reddit: 'Reddit', instagram: 'Instagram' };
const NO_COLLECTOR = new Set(['instagram']);

/** Number fields, in the order they read best. `scale` keeps seconds out of milliseconds. */
const TIMING_FIELDS = [
  ['text', 'Shortest a card stays', 'seconds', 1000],
  ['textCap', 'Longest a card stays', 'seconds', 1000],
  ['wordsPerMinute', 'Reading speed', 'words per minute', 1],
  ['image', 'Picture, with no caption to read', 'seconds', 1000],
  ['videoCap', 'Longest a video may run', 'seconds', 1000],
];

const FEED_FIELDS = [
  ['minGapMs', 'Wait between actions', 'seconds', 1000],
  ['maxPerMinute', 'Most actions a minute', '', 1],
  ['maxPerHour', 'Most actions an hour', '', 1],
  ['topicsTtlMs', 'Refresh trends every', 'minutes', 60_000],
  ['targetQueue', 'Stop collecting at', 'cards queued', 1],
  ['urgentRemaining', 'Collect urgently below', 'cards left', 1],
];

const el = (id) => document.getElementById(id);
let current = { ...DEFAULT_SETTINGS };
let statusTimer = null;

function say(message) {
  const status = el('status');
  status.textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    status.textContent = '';
  }, 2200);
}

/* ---- building the controls --------------------------------------------- */

function buildSources() {
  const box = el('sources');
  box.replaceChildren();

  for (const platform of SUPPORTED_SOURCES) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.platform = platform;

    if (NO_COLLECTOR.has(platform)) {
      input.disabled = true;
      label.className = 'disabled';
    }

    label.append(input, document.createTextNode(SOURCE_LABELS[platform] ?? platform));
    if (NO_COLLECTOR.has(platform)) label.append(' (soon)');
    box.append(label);
  }
}

function buildNumbers(containerId, section, fields) {
  const box = el(containerId);
  box.replaceChildren();

  for (const [field, label, unit, scale] of fields) {
    const [min, max] = LIMITS[`${section}.${field}`];
    const row = document.createElement('label');
    row.className = 'row';

    const text = document.createElement('span');
    text.textContent = label;
    const range = document.createElement('small');
    // Say the bounds up front, so a clamped value is not a surprise.
    range.textContent = `${min / scale}–${max / scale}${unit ? ` ${unit}` : ''}`;
    text.append(range);

    const input = document.createElement('input');
    input.type = 'number';
    input.dataset.section = section;
    input.dataset.field = field;
    input.dataset.scale = String(scale);
    input.min = String(min / scale);
    input.max = String(max / scale);
    input.step = scale === 1 ? '1' : 'any';

    row.append(text, input);
    box.append(row);
  }
}

/* ---- showing what is actually in force --------------------------------- */

function render(settings) {
  current = settings;

  for (const input of document.querySelectorAll('#sources input')) {
    input.checked = Boolean(settings.sources[input.dataset.platform]);
  }

  for (const input of document.querySelectorAll('input[data-section]')) {
    const { section, field } = input.dataset;
    input.value = String(settings[section][field] / Number(input.dataset.scale));
  }

  el('layout-replies').value = settings.layout.replies;
  el('layout-max').value = String(settings.layout.maxRepliesPerSide);
  el('layout-justify').checked = settings.layout.justifyBody;

  const subs = settings.reddit.subreddits;
  if (document.activeElement !== el('subreddits')) el('subreddits').value = subs.join('\n');
  el('subreddits-hint').textContent = `${subs.length} of ${MAX_SUBREDDITS} in the rotation.`;
}

/* ---- saving ------------------------------------------------------------ */

async function save(patch, note = 'Saved') {
  // Resolve before storing: what is written is what the channel will act on,
  // and what is shown is what was written. A value the rules clamped snaps
  // back in front of you rather than being quietly different from the number
  // on screen.
  const resolved = resolveSettings({ ...current, ...patch });

  let saved = true;
  try {
    await chromeStorage.set(SETTINGS_KEY, resolved);
  } catch {
    // Opened outside the extension, where there is nowhere to save to. The
    // page still works as a preview of the controls.
    saved = false;
  }

  render(resolved);
  say(saved ? note : 'Not saved — open this from the extension');
}

function wire() {
  el('sources').addEventListener('change', (event) => {
    const { platform } = event.target.dataset;
    if (platform) save({ sources: { ...current.sources, [platform]: event.target.checked } });
  });

  for (const box of [el('timing'), el('feed')]) {
    box.addEventListener('change', (event) => {
      const { section, field, scale } = event.target.dataset;
      if (!field) return;
      const value = Number(event.target.value) * Number(scale);
      save({ [section]: { ...current[section], [field]: value } });
    });
  }

  el('layout-replies').addEventListener('change', (event) => {
    save({ layout: { ...current.layout, replies: event.target.value } });
  });
  el('layout-max').addEventListener('change', (event) => {
    save({ layout: { ...current.layout, maxRepliesPerSide: Number(event.target.value) } });
  });
  el('layout-justify').addEventListener('change', (event) => {
    save({ layout: { ...current.layout, justifyBody: event.target.checked } });
  });

  // On blur, not on every keystroke: nobody wants their half-typed
  // subreddit cleaned up under the cursor.
  el('subreddits').addEventListener('blur', (event) => {
    const names = parseSubreddits(event.target.value);
    const dropped = event.target.value.split(/[\s,]+/).filter(Boolean).length - names.length;
    save(
      { reddit: { subreddits: names } },
      dropped > 0 ? `Saved — ${dropped} ignored` : 'Saved',
    );
  });

  el('reset').addEventListener('click', async () => {
    await chromeStorage.set(SETTINGS_KEY, { ...DEFAULT_SETTINGS });
    render(resolveSettings(DEFAULT_SETTINGS));
    say('Back to defaults');
  });
}

async function main() {
  el('logo').append(appLogo(''));
  buildSources();
  buildNumbers('timing', 'timing', TIMING_FIELDS);
  buildNumbers('feed', 'feed', FEED_FIELDS);
  wire();

  let stored = null;
  try {
    stored = await chromeStorage.get(SETTINGS_KEY, null);
  } catch {
    // Opened outside the extension; the defaults are a fine preview.
  }
  render(resolveSettings(stored));
}

main();
