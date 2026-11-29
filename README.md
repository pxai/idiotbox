# Idiotbox

A zero-backend Chrome extension (Manifest V3) that turns your already logged-in social feeds into a
continuous, fullscreen, lean-back TV channel. Content is read from the rendered DOM of your own
tabs — no platform APIs, no servers, nothing leaves your browser.

Sources: **X** and **Reddit**, interleaved. Instagram is not built yet.

While the channel is playing it keeps **one** pinned, muted background tab of its own and reads
the rendered page there. It never touches a tab you opened, and it closes its own when you stop
watching. A tab is unavoidable: both sites render their feeds client-side and refuse to be
framed, so there is no way to read them without a real page.

Status: **MVP feature-complete, pending a live run.** See [TASKS.md](./TASKS.md).

The project page — what it is, with screenshots — is at
[pxai.github.io/idiotbox](https://pxai.github.io/idiotbox/), built from
[`docs/`](./docs), along with the
[privacy policy](https://pxai.github.io/idiotbox/privacy.html) the Chrome Web Store
requires. Both are plain HTML sharing one stylesheet, with no build step and no
third-party anything: edit and push.

Submitting to the store? The single-purpose statement, the permission justifications and
the data-practice answers are kept in [CHROME-WEB-STORE.md](./CHROME-WEB-STORE.md), with
upload-ready screenshots in `docs/media/store-*.png`.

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

The player shows the running version in its HUD, and both the player and the
worker log it to the console. If a fix does not seem to have landed, check
that first: a tab opened before an extension reload is talking to a dead
extension until it reloads itself.

While actively editing, you can instead **Load unpacked** the repo root — the manifest sits there
and Chrome reads `src/` directly, so you only need **Reload**, no rebuild. Build before sharing or
when you want to confirm the packaged output is correct.

## Try a build from a PR

Every PR gets the built extension attached by CI, with the download links in a comment on the PR.
Download **idiotbox-unpacked**, unzip, and Load unpacked as above — no checkout, no build.

## Local tasks

```bash
npm run lint      # ESLint          (npm run lint:fix to autofix)
npm test          # unit tests, node --test
npm run build     # manifest check -> dist/idiotbox/ + dist/idiotbox-<version>.zip
npm run verify    # lint + test + build, i.e. what CI runs
```

Brand icons come from [Simple Icons](https://simpleicons.org) (CC0 1.0) and are generated into
`src/player/brand-icons.js` by `npm run build:icons`. They are bundled, not fetched — the
extension makes no network request of its own.

The app logo lives in `icons/app-logo.svg` and is the source for both the module the pages draw
(`npm run build:logo`, so the artwork takes the colour of the page it is on) and the toolbar
PNGs (`node scripts/build-app-icons.js`, which needs ImageMagick and is not part of the build —
the PNGs are committed).

A thread is shown as pages of one card, with a `1/n` under the text: → turns the page and only
moves on to the next card after the last one.

Working on the player UI without an extension context? `player.html?mock=1` plays a hardcoded mock
queue, so it runs from any local static server; add `&empty=1` to see the empty state and its
network picker, or `&replies=around|both|left|right|off` to try the layouts.

Settings live on the extension's own options page (right-click the toolbar icon, or the
Settings button in the popup): sources, subreddits, layout, timing and how often Idiotbox is
allowed to touch a site. The pacing values are capped in `src/core/settings.js` rather than in
the page, because they are what keeps this a polite visitor.

Working on this with an AI assistant? Start with [AGENTS.md](./AGENTS.md).
