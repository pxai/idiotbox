# Idiotbox

A zero-backend Chrome extension (Manifest V3) that turns your already logged-in social feeds into a
continuous, fullscreen, lean-back TV channel. Content is read from the rendered DOM of your own
tabs — no platform APIs, no servers, nothing leaves your browser.

Status: **MVP in progress.** See [TASKS.md](./TASKS.md).

## Install (development)

1. `chrome://extensions` → enable **Developer mode**
2. **Load unpacked** → select this folder
3. Click the Idiotbox icon → **Launch Idiotbox**

## Development

```bash
npm test       # unit tests (node --test, no dependencies)
npm run verify # manifest check + tests
npm run build  # stage the loadable extension into dist/
```

Working on this with an AI assistant? Start with [AGENTS.md](./AGENTS.md).
