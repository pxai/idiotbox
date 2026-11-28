# Idiotbox

A zero-backend Chrome extension (Manifest V3) that turns your already logged-in social feeds into a
continuous, fullscreen, lean-back TV channel. Content is read from the rendered DOM of your own
tabs — no platform APIs, no servers, nothing leaves your browser.

Status: **MVP in progress.** See [TASKS.md](./TASKS.md).

## Try it in Chrome

```bash
nvm use          # Node 22 (>= 20 required)
npm install
npm run build
```

Then:

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. **Load unpacked** → select `dist/idiotbox/`
4. Click the Idiotbox toolbar icon → **Launch Idiotbox**

`npm run build` also writes `dist/idiotbox-<version>.zip` if you want to hand the extension to
someone else or upload it. After changing any file, re-run `npm run build` and hit **Reload** on the
extension card.

While actively editing, you can instead **Load unpacked** the repo root — the manifest sits there
and Chrome reads `src/` directly, so you only need **Reload**, no rebuild. Build before sharing or
when you want to confirm the packaged output is correct.

## Local tasks

```bash
npm run lint      # ESLint          (npm run lint:fix to autofix)
npm test          # unit tests, node --test
npm run build     # manifest check -> dist/idiotbox/ + dist/idiotbox-<version>.zip
npm run verify    # lint + test + build, i.e. what CI runs
```

Working on this with an AI assistant? Start with [AGENTS.md](./AGENTS.md).
