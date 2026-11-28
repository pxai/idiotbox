import { appLogo } from '../player/app-logo.js';
import { DEFAULT_SOURCES } from '../core/sources.js';

const statusEl = document.getElementById('status');

async function loadSources() {
  const { sources } = await chrome.storage.local.get('sources');
  return { ...DEFAULT_SOURCES, ...sources };
}

async function render() {
  const sources = await loadSources();
  for (const box of document.querySelectorAll('#sources input')) {
    box.checked = Boolean(sources[box.dataset.platform]);
  }
  const { queue = [] } = await chrome.storage.local.get('queue');
  statusEl.textContent = `${queue.length} item${queue.length === 1 ? '' : 's'} queued`;
}

document.getElementById('sources').addEventListener('change', async (event) => {
  const box = event.target;
  if (!box.dataset.platform) return;
  const sources = await loadSources();
  sources[box.dataset.platform] = box.checked;
  await chrome.storage.local.set({ sources });
});

document.getElementById('launch').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('src/player/player.html') });
  window.close();
});

render();

// The logo is one SVG file generated into a module, so it takes the colour
// of whatever page draws it.
document.getElementById('logo')?.append(appLogo(''));
