# TASKS

Milestones are sequential: finish and verify one before starting the next. Each task is sized to
be a single commit. `[x]` = done and verified.

## Milestone 0 — Scaffolding & local tooling ✅

- [x] `git init`, directory structure, placeholder icons
- [x] `package.json` (ESM, no runtime dependencies)
- [x] `scripts/check-manifest.js` — manifest is valid MV3, referenced files exist, version matches
- [x] **`npm run build` produces an extension you can load in Chrome** —
      `dist/idiotbox/` (Load unpacked) plus `dist/idiotbox-<version>.zip` for sharing; the build
      runs the manifest check first and prints the chrome://extensions steps
- [x] **Local tasks:** `npm run lint` (ESLint, flat config), `npm test` (`node --test`),
      `npm run build`, and `npm run verify` = lint + test + build
- [x] Node pinned to 22 via `.nvmrc` (ESLint needs >= 20; Node 18 cannot print lint findings)
- [x] CI workflow: `npm ci` → lint → test → build, uploading the unpacked and zipped extension
- [x] `AGENTS.md`, `CLAUDE.md`, `TASKS.md`, `README.md`
- [ ] **Verify:** `npm run verify` green, then load `dist/idiotbox/` in Chrome and open the player

## Milestone 1 — Manifest & skeleton ✅

- [x] `manifest.json` — MV3, permissions `storage`/`tabs`/`scripting`/`activeTab`, host permissions
      for x.com, reddit.com, instagram.com
- [x] Popup: **Launch Idiotbox** button opens `src/player/player.html` in a new tab
- [x] Popup: per-platform source toggles persisted to `chrome.storage.local`
- [x] `src/core/schema.js` — `makeItem()`, `validateItem()`, `primaryMediaType()` + unit tests
- [x] Service worker: install defaults, answer `PING`
- [x] Player shell: dark fullscreen page that confirms it can reach the worker
- [ ] **Verify:** `npm run build`, load `dist/idiotbox/`, popup opens the player, toggles
      survive a popup reopen

## Milestone 2 — Player UI & mock queue

- [ ] `src/player/mock-queue.js` — 5 hardcoded `MediaItem`s: 2 text-only, 2 image, 1 video
- [ ] Render one item: media on stage, author + handle + avatar + platform badge + post text overlay
- [ ] Dwell timers via `primaryMediaType()`: text 8 s, image 10 s, video `ended` (cap 60 s)
- [ ] Bottom progress bar driven by the dwell timer; resets on advance
- [ ] Crossfade between items (~400 ms); no layout jump on aspect-ratio change
- [ ] Ken Burns slow-zoom on image items (CSS only)
- [ ] Keyboard: `→` next, `←` previous, `Space` pause/resume (timer **and** video), `M` mute,
      `F` fullscreen, `O` open `originalUrl` in a new tab
- [ ] Minimal HUD: show controls on key/mouse activity, fade out after ~3 s idle
- [ ] Unit-test the dwell-time and advance logic by extracting it into a pure function
- [ ] **Verify:** by hand, full loop through the 5 mock items with every shortcut

## Milestone 3 — First collector (X)

- [ ] `src/collectors/base-collector.js` — `extractVisibleItems()`, `scrollAndLoadMore()`,
      `isLoggedIn()`; throw `NotImplemented` in the base
- [ ] `src/collectors/x-collector.js` — parse `article[data-testid="tweet"]`:
      `[data-testid="tweetText"]`, `[data-testid="tweetPhoto"] img`, `[data-testid="User-Name"]`,
      `time[datetime]`, status permalink; per-post try/catch
- [ ] `src/core/queue-manager.js` — FIFO over `chrome.storage.local`, `enqueue()`/`next()`/`size()`,
      cap the stored queue + unit tests
- [ ] Service worker: `REQUEST_MORE_CONTENT` → find an open x.com tab (or open one pinned+muted),
      inject the collector via `chrome.scripting`, validate items, enqueue
- [ ] Player reads from the real queue instead of the mock, and requests more below 10 items
- [ ] Parse test against a trimmed saved tweet fragment in `test/fixtures/`
- [ ] **Verify:** by hand, live tweets from a logged-in tab reach the player

## Milestone 4 — Deduplication & auto-refill

- [ ] `src/core/deduplicator.js` — rolling window of the last 1000 seen IDs, `filterNew()`,
      persisted to `chrome.storage.local` + unit tests (window eviction, repeat IDs)
- [ ] Wire dedup between collection and `enqueue`
- [ ] Auto-refill when unplayed items `< 5`: trigger `scrollAndLoadMore()` with 1500–3000 ms
      randomized delays
- [ ] Pause all collection when the player tab is closed or hidden; resume when it returns
- [ ] Graceful empty state: a card explaining what to do when nothing can be collected
- [ ] **Verify:** by hand, the channel runs unattended for ~10 minutes without repeats or stalls

## Milestone 5 — Second platform (Reddit)

- [ ] `src/collectors/reddit-collector.js` — parse `shreddit-post` attributes
      (`post-title`, `author`, `permalink`, `content-href`, `created-timestamp`)
- [ ] Interleave platforms in the queue instead of draining one source at a time
- [ ] Platform badge styling per source in the player
- [ ] Parse test against a trimmed `shreddit-post` fixture
- [ ] **Verify:** by hand, a mixed X + Reddit playlist

## Backlog (not MVP)

- [ ] Settings page: dwell times, max video length, per-source weighting
- [ ] Instagram collector
- [ ] Real icons (`icons/` currently holds generated placeholders)
- [ ] Remember playback position across player reloads
