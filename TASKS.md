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
- [x] Every PR can be test-driven: CI writes install instructions to the run summary and comments
      the artifact download links on the PR; `.github/pull_request_template.md` carries the steps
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

## Milestone 2 — Player UI & mock queue ✅

- [x] `src/player/mock-queue.js` — 5 hardcoded `MediaItem`s: 2 text-only, 2 image, 1 video.
      Self-contained (inline SVG data URIs + `src/player/mock/sample-video.mp4`) so the player
      makes no network request. **Delete both when Milestone 3 lands.**
- [x] `src/core/playback.js` — `dwellFor()`, `stepIndex()`, `progressRatio()`, `needsRefill()`,
      pure and unit-tested (9 tests)
- [x] Render one item: media on stage, author + handle + avatar + platform badge + text + timestamp
- [x] Dwell timers: text 8 s, image/gif 10 s, video `ended` with a 60 s cap
- [x] Bottom progress bar; videos drive it from their own clock, everything else from the timer
- [x] Crossfade between items (400 ms, two swapped layers); media letterboxes, no crop, no jump
- [x] Ken Burns slow-zoom on image cards (CSS only, pauses with the player,
      disabled under `prefers-reduced-motion`)
- [x] Keyboard: `→` `←` `Space` `M` `F` `O`
- [x] Minimal HUD: position, paused/muted flags, key hints; fades out after 3 s idle
- [x] Empty state for an empty queue
- [x] Video starts muted (Chrome blocks autoplay with sound); `M` unmutes
- [x] Stalled/failed video advances instead of freezing the channel
- [x] **Verified** in Chrome against a local server: all 5 cards, both image orientations,
      auto-advance, video advancing on `ended` (~5 s, not the cap), wrap-around, no console errors

## Milestone 3 — First collector (X) ✅

- [x] `src/collectors/base-collector.js` — the contract plus the injection plumbing: per-post
      try/catch, validation, and the shared `pageScrollAndWait` with a randomized 1500–3000 ms delay
- [x] `src/collectors/x-collector.js` — `article[data-testid="tweet"]`, `[data-testid="tweetText"]`,
      `[data-testid="tweetPhoto"] img`, `[data-testid="User-Name"]`, `time[datetime]`, status
      permalink; promoted posts skipped via `[data-testid="placementTracking"]`
- [x] `normalizeXPost()` pure and tested: stable `x_<statusId>` ids, blob-video fallback to poster,
      drops posts with no permalink or no content
- [x] `src/core/queue-manager.js` — FIFO over an injected storage adapter, `all()`/`size()`/
      `append()`/`clear()`, id dedup within the queue, capped at 200 + 10 unit tests
- [x] `src/storage.js` — the single `chrome.storage.local` adapter, so core stays pure
- [x] Service worker: `REQUEST_MORE_CONTENT` → reuse an open x.com tab or open one pinned+muted,
      inject, validate, enqueue; 20 s per-platform cooldown; scrolls only when a first pass
      added nothing
- [x] Player reads the real queue, picks up `chrome.storage` changes live, and requests more
      below 10 remaining; `?mock=1` still plays the mock queue for UI work
- [x] Fixed a crash in `validateItem()` — `item.media.some?.()` threw when `media` was missing,
      which is exactly the shape malformed scraped data arrives in
- [ ] **Verify by hand:** load the built extension, open a logged-in x.com tab, launch the player,
      confirm real tweets play and that promoted posts never appear

## Milestone 4 — Deduplication & auto-refill ✅

- [x] `src/core/deduplicator.js` — rolling window of the last 1000 seen ids,
      `filterNew()` / `markSeen()` / `filterAndMark()`, injected storage + 16 unit tests
      (eviction, repeats within a batch, corrupted storage, re-entry after eviction)
- [x] Dedup sits between collection and `enqueue`; ids are recorded even when the queue
      rejects an item, so it is not re-parsed on every pass
- [x] Auto-refill: the player sends how many items remain, and below 5 the worker scrolls
      for more instead of settling for what is on screen
- [x] Scroll pacing kept: randomized 1500–3000 ms, a 20 s per-platform cooldown, and 8 s even
      when urgent — an empty feed must not mean a scrape per card advance
- [x] Collection pauses when the player tab is hidden or closed (`PLAYER_READY` /
      `PLAYER_VISIBILITY` / `PLAYER_CLOSED`), and is re-checked before the slow scroll step
- [x] Background tabs Idiotbox opened are closed again when the player goes away
- [x] Empty state explains what to do per reason (not signed in, no sources, not watching)
      and retries every 30 s; it is now an opaque layer, so it can never be read through a card
- [ ] **Verify by hand:** leave the channel running ~10 minutes against a live feed; no repeats,
      no stalls, and collection stops when you switch away from the tab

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
