/**
 * TV player.
 *
 * Milestone 1 scope: a dark fullscreen shell that confirms the background
 * worker is alive. The playback loop, dwell timers, crossfades and keyboard
 * controls land in Milestone 2 — see TASKS.md.
 */

const placeholder = document.getElementById('placeholder');

async function main() {
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'PING' });
    if (!reply?.ok) throw new Error('no reply from the background worker');
    placeholder.textContent = 'Idiotbox is ready — no content yet.';
  } catch (error) {
    placeholder.textContent = `Idiotbox could not reach the extension: ${error.message}`;
  }
}

main();
