import { appLogo } from '../player/app-logo.js';
import { SETTINGS_KEY, resolveSettings } from '../core/settings.js';

const statusEl = document.getElementById('status');

/** The one settings record, validated. The options page writes the rest. */
async function loadSettings() {
  const { settings } = await chrome.storage.local.get(SETTINGS_KEY);
  return resolveSettings(settings);
}

async function render() {
  const { sources } = await loadSettings();
  for (const box of document.querySelectorAll('#sources input')) {
    box.checked = Boolean(sources[box.dataset.platform]);
  }
  const { queue = [] } = await chrome.storage.local.get('queue');
  statusEl.textContent = `${queue.length} item${queue.length === 1 ? '' : 's'} queued`;
}

document.getElementById('sources').addEventListener('change', async (event) => {
  const box = event.target;
  if (!box.dataset.platform) return;
  const settings = await loadSettings();
  settings.sources[box.dataset.platform] = box.checked;
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
});

document.getElementById('settings')?.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

document.getElementById('launch').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('src/player/player.html') });
  window.close();
});

render();

// The logo is one SVG file generated into a module, so it takes the colour
// of whatever page draws it.
document.getElementById('logo')?.append(appLogo(''));
