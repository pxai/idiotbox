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

## Milestone 5 — Second platform (Reddit) ✅

- [x] `src/collectors/reddit-collector.js` — reads `shreddit-post` attributes (`post-title`,
      `author`, `subreddit-prefixed-name`, `permalink`, `content-href`, `post-type`,
      `created-timestamp`); promoted posts skipped
- [x] `normalizeRedditPost()` pure and tested against `test/fixtures/shreddit-posts.json`:
      text, image, gif, link and v.redd.it video shapes
- [x] v.redd.it video falls back to the thumbnail — DASH/HLS will not play in a plain `<video>`
      and bundling a player is not worth it
- [x] `src/core/playlist.js` — `interleave()` round-robins each platform's batch before it
      reaches the queue, so the channel cuts between sources instead of draining one feed
- [x] `src/core/sources.js` — one definition of the platforms and defaults, shared by the popup
      and the worker; Reddit on by default
- [x] Platform badge styling per source (landed with Milestone 2, now actually exercised)
- [x] Dropped the Instagram host permission until a collector exists, and marked it "soon"
      in the popup rather than offering a toggle that does nothing
- [ ] **Verify by hand:** with x.com and reddit.com tabs open, confirm a mixed playlist that
      alternates sources rather than playing one platform to exhaustion

## Milestone 6 — Collect without a session where the site allows it

Idiotbox should play whatever a platform shows the public, and only *require* a session where
the site itself does. Today both collectors effectively assume a logged-in tab: the X collector
refuses outright without one, and the Reddit collector is lenient but still opens a logged-in
entry point and has never been checked against an anonymous page.

**First, settle what is actually possible.** The two research tasks below gate the rest — do them
in a Chrome **guest window** (no profile, no cookies), because the only honest answer comes from a
real browser with no session. Known already: `https://x.com/home` answers an anonymous request
with a 307 to the login wall.

### Shared contract

- [ ] Rename `isLoggedIn()` → `canCollect()` across `BaseCollector` and both collectors. It
      already means "can this page give us a feed"; the current name says something else and
      pushed the X collector into refusing anonymous pages it was never asked to refuse
- [ ] Collectors report session state alongside items: `'authenticated' | 'anonymous' | 'blocked'`,
      so the worker can tell "nothing new" from "this site wants a login"
- [ ] Per-platform entry URL chosen by session state, so an anonymous collector never opens a
      page that is only a login wall
- [ ] Distinct reasons out of `collectAll()` — `needs-session`, `no-feed-found`, `blocked` —
      instead of today's single `not logged in to <platform>` string
- [ ] Empty-state copy per reason: "X requires signing in" reads differently from "Reddit
      returned nothing", and the current text implies the user did something wrong
- [x] Empty state shows the supported networks as buttons that open each feed, so signing in is
      one click away; platforms without a collector are shown dimmed and marked "soon"
- [x] Brand artwork from Simple Icons (CC0), generated into `src/player/brand-icons.js` by
      `npm run build:icons` — bundled, so the page still makes no network request
- [ ] Reddit self-text into `text`, so anonymous Reddit cards have a body and not just a
      headline (shares the post-page visit with Milestone 8)

### X

- [ ] **Research (gates the rest):** in a guest window, record what each of these renders for an
      anonymous visitor — `/home`, `/<handle>`, `/<handle>/status/<id>`, `/explore`, `/i/trends`.
      Write the findings into a comment at the top of `x-collector.js` with the date, because
      this is exactly the kind of thing that changes without notice
- [ ] Detect the login wall explicitly (redirect to `/i/flow/login`, `[data-testid="loginButton"]`)
      and return `blocked`, rather than an empty batch that looks like a quiet failure
- [ ] If any anonymous surface does carry posts: add it as the anonymous entry URL, confirm the
      existing `article[data-testid="tweet"]` selectors still apply there, and add tests for the
      raw shape it returns
- [ ] If nothing does: stop opening a background x.com tab when there is no session — it would
      sit on a login page forever — and say so once in the empty state rather than retrying
- [ ] Either way, keep the logged-in path working exactly as it does now

### Reddit

- [ ] **Research (gates the rest):** confirm in a guest window that `/r/popular/` renders
      `shreddit-post` elements anonymously, and capture a fixture from that page —
      attributes may differ from the logged-in markup (`user-logged-in` will not be there)
- [ ] Add `test/fixtures/shreddit-posts-anonymous.json` and run the existing normalization
      tests against it too, so the anonymous shape is covered
- [ ] Anonymous entry URL `https://www.reddit.com/r/popular/`; keep the home feed for a session,
      since that is the personalized one
- [ ] Skip the age-gate and quarantine interstitials instead of stalling on them
- [ ] Let the user pick subreddits in the popup (default `r/popular`), which also gives the
      anonymous path something worth watching

### Verification

- [ ] Guest window, no sources signed in: the channel plays Reddit and says plainly why X is
      absent
- [ ] Normal window, both signed in: unchanged from Milestone 5
- [ ] Reddit signed out, X signed in: a mixed playlist, with Reddit coming from `r/popular`

## Milestone 7 — Settings page ✅

Everything tunable used to be a constant in a source file. The settings page makes the channel
yours without a rebuild, and gives the Milestone 6 work somewhere to put its choices.

- [x] `options_ui` in the manifest (`open_in_tab: true` — it is a page, not a dialog),
      `src/options/options.html|css|js`, and a Settings link in the popup
- [x] `src/core/settings.js` — defaults, validation and merge, pure and unit-tested, read through
      the same injected-storage pattern as the queue. One definition, like `sources.js`
- [x] Playback: the dwell floor and ceiling, reading speed, picture time, video cap
- [ ] Playback, still missing: crossfade duration, Ken Burns on/off, start muted on/off
- [x] Layout: how replies are arranged, how many per side, and whether the body is justified
- [x] Sources: per-platform on/off, on both the options page and the popup's quick toggles
- [ ] Sources, still missing: per-source weighting in the interleave
- [x] Collection: the feeder's pacing, each clamped by `LIMITS` — these decide whether
      Idiotbox is a polite visitor to a site, so they are capped in the core, not in the UI
- [ ] Data: show what is stored (queue size, seen ids), "clear seen history" and "clear queue"
- [x] Subreddits: typed however people type lists, deduped case-insensitively, capped at 12,
      and an emptied list restores the defaults rather than silencing Reddit
- [x] The player reads settings live (`chrome.storage.onChanged`), so a change applies to the
      next card rather than needing a reload
- [x] Every setting falls back to its default when storage holds junk — 20 tests say so
- [x] The page shows what is *in force*: it saves the resolved record and re-renders from it,
      so a clamped value snaps back in front of you
- [ ] **Verify by hand:** change each setting and watch the running channel respond

## Milestone 8 — Actually collect replies

Replies live on a post's own page, not in the feed, so each one costs a page load — exactly the
traffic the scraping rules exist to limit. **X is done; Reddit is not.**

- [x] The budget, decided first: only the player asks, and only for the next 2 cards
      (`REPLY_PREFETCH_AHEAD`), never the card on screen — re-rendering it would restart its
      dwell timer. One post at a time, with a 10 s floor between them
- [x] One dedicated tab that Idiotbox opened and may therefore navigate; a tab the user opened
      is never touched. It is closed with the rest when the player goes away
- [x] That tab is excluded from the collector's own tab lookup — it sits on a post page, which
      matches the same URL patterns, and scraping or scrolling it instead of a feed would be
      both wrong and rude
- [x] X: `article[data-testid="tweet"]` on `/<handle>/status/<id>`, minus the first article,
      which is the post itself; `normalizeXReply` pure and tested
- [x] X: engagement read from the action bar's aria-label ("12 replies, 3 reposts, 1.2K likes"),
      which carries the real numbers rather than the abbreviated button text
- [x] `queue.updateItem()` attaches replies to a post already in the playlist, in place, without
      re-collecting it; the player refreshes items it already holds rather than only appending
- [x] `repliesFetchedAt` records the attempt, so a post with no replies is not fetched again on
      every pass
- [x] Degrades quietly: a failure still records the attempt, and the card plays with its rails
      collapsed
- [x] Reddit: `shreddit-comment` elements on a post page — `author`, `score`, `depth`.
      Top-level only (`depth="0"`); the comment score goes into `reply.score`, so the existing
      ranking places them and the rail shows the number
- [x] Reddit self-text: `[slot="text-body"]` on the post page, collected on the same visit as
      the comments rather than costing a second page load
- [x] The number on a reply follows the platform: ♥ for X likes, ▲ for Reddit upvotes
- [ ] Reddit: collect self-text (`post-body`) into `text` on the same visit, so Reddit cards get
      a justified body rather than only a headline
- [ ] **Verify by hand:** replies appear on live X cards, the reply tab is reused rather than
      multiplied, and collecting them does not visibly slow the channel or trip rate limiting

## Milestone 9 — The ring, further

Replies now sit in a ring of six around the post, ranked by engagement. Worth doing next:

- [ ] Rank on more than likes where a platform offers it — a reply with few likes but many
      replies of its own is often the interesting one. `replyScore()` is the single place
- [ ] Show the author's avatar on a reply, which at the moment only the post has
- [ ] Let a long reply expand toward the content rather than clamping at six lines
- [ ] Decide what happens on a narrow window: the ring needs roughly 1100px before the rails
      squeeze the measure. Below that, fall back to `off` rather than three cramped columns
- [ ] **Verify by hand:** a live X post with many replies — the six shown should be the six
      worth reading

## Milestone 10 — Keep the channel fed ✅ (X)

A queue topped up only when it runs dry gives you ten posts and then repeats. The channel has to
keep filling *while* it plays, and the home timeline alone is one finite page, so a channel fed
only from it circles.

- [x] `src/core/feeder.js` — one pure function decides what to do next and whether it is allowed
      yet: a 15 s floor between actions, at most 3 a minute **and 60 an hour**, nothing at all
      unless the player is watching, nothing once the queue holds 200. 23 unit tests
- [x] Priority order: running dry beats everything; then stale trends; then replies for cards
      coming up; then breadth, alternating trend searches with the timeline. A healthy queue
      means **doing nothing**, which is the correct answer rather than a gap in the logic
- [x] The player ticks every 10 s while visible; the worker performs at most one action per tick.
      A tick is not an action — most do nothing
- [x] X trends from `/explore/tabs/trending`, rotated so the channel does not circle one subject;
      `cleanTrendName` drops the category and post-count lines around the name
- [x] Trend search uses the **Top** tab (`&f=top`), not Latest: the point is what people engaged
      with, not what was posted most recently
- [x] One tab for everything Idiotbox navigates — post pages, trends, searches — reused, and
      excluded from the collector's own tab lookup
- [x] Reddit: subreddits are the equivalent of trends and cost no page load to "discover", so
      the feeder now rotates a mixed list — `{platform, query}` either way, round-robined so
      neither platform monopolises the channel. `/top/?t=day`, for the same reason X asks for Top
- [x] The settings page chooses the subreddits; `DEFAULT_SUBREDDITS` is the starting list
- [ ] **Verify by hand:** leave it running an hour. The channel should never repeat or stall, and
      the service worker log should show far fewer actions than the ceilings allow

## Milestone 11 — What the first real run showed ✅

Three things were wrong the moment this met a live timeline, none of which the mock could show:

- [x] **Only a handful of posts, then repeats.** X renders about a screenful and *recycles* the
      nodes behind it, so a visit that scrolled once and read what was left brought back three
      or four posts. `scrollAndLoadMore(passes)` now harvests after every pass and keeps the
      union; a visit is 3 passes, 5 when the queue is nearly dry
- [x] **No replies around the post.** The worker waited a fixed 1.5–3 s after opening a post
      page, read whatever was there — usually nothing, since X draws the post first and the
      thread a moment later — and recorded `repliesFetchedAt`, so the card stayed bare for
      good. Collectors now expose `isReady` and the worker polls it for up to 12 s; a page that
      never renders is retried on a later pass, up to 3 attempts
- [x] **Every text card held the stage for the same 8 s**, so a one-line post dragged and a long
      one left before you had finished. Dwell is now reading time: ~160 wpm, floor 6 s, cap 24 s,
      title included. A captioned image gets the longer of looking and reading
- [x] `pause()` is a named seam on the collector rather than inline timers, so the delays that
      decide how we treat someone else's site are in one place — and the suite no longer sits
      through them (6.4 s → 0.14 s)
- [ ] **Verify by hand:** a live run should fill past 20 posts in the first couple of minutes,
      and cards should gain replies as the feeder reaches them

## Milestone 12 — The logo ✅

- [x] `icons/app-logo.svg` tidied (Inkscape metadata out, `fill="currentColor"` in) and made the
      single source for everything else
- [x] `npm run build:logo` generates `src/player/app-logo.js`; the popup header and the empty
      screen both draw it, each in its own colour
- [x] `node scripts/build-app-icons.js` renders `icons/icon-{16,32,48,128}.png` — the logo
      reversed out of a pink tile, because the bare artwork is unreadable at 16px. Needs
      ImageMagick, so it stays out of `npm run build`
- [x] A test fails if the SVG and the generated module drift apart
- [x] `?empty` now works outside the extension — the player no longer assumes `chrome.*` exists,
      which is what the dev flags are for

## Milestone 13 — Settings, the rest

- [ ] Timing per source — a Reddit text wall and a one-line post are already timed apart, but
      someone may want video capped shorter than X allows
- [ ] A "what is it doing" panel: the feeder's last few actions and the next one due. The
      service worker console has this and nobody should need the console
- [ ] Per-platform topic lists for X, so trends can be excluded as well as followed
- [ ] **Verify by hand:** change the pacing, watch the worker log obey it

## Milestone 14 — The worker forgot everything ✅

The channel stopped after about six cards and never recovered. The cause was not the collectors
or the feeder: an **MV3 service worker is killed after roughly 30 seconds of inactivity** and
restarted with every module-level variable reset, and the worker kept everything that mattered
in `let`s.

- [x] Presence was a latch set once by `PLAYER_READY`. After the first restart the worker
      believed nobody was watching and refused to collect anything, for good. It is now a
      **heartbeat**: the player's tick refreshes it, and it goes stale on its own if the ticks
      stop, so a restarted worker picks the player up within one tick
- [x] That also explains the six: with presence false, `collectFrom` returns what is on screen
      without scrolling — three posts a platform
- [x] The pacing history reset on every restart, so the per-minute and per-hour ceilings never
      actually applied. Persisted
- [x] The topic cursor reset, so the rotation began at the first topic again and again,
      re-reading posts it had already seen. Persisted
- [x] The tabs the worker opened were forgotten, so it opened more. Persisted
- [x] `src/core/feed-state.js` holds all of it behind injected storage, with 15 tests that
      restart the worker by building a new instance over the same storage
- [x] `test/service-worker.test.js` — **the worker itself, driven against a fake `chrome`**.
      It had never been tested at all, and every one of these bugs lived there rather than in
      the logic the tests did cover
- [ ] **Verify by hand:** leave it running ten minutes. The queue counter should keep climbing
      and the worker console should print a `[feeder]` line for each action

## Milestone 15 — Green, and the person in the right place ✅

- [x] The accent is GitHub's button green `#238636` — progress bar, tile, logo, focus rings.
      Small text uses `#3fb950`, because the darker green is 4.28:1 on the player background and
      small text needs 4.5
- [x] The updated logo tidied and regenerated into the module and the four PNGs.
      `build-logo.js` now also rejects a fill pinned in a `style` attribute, which is how this
      one arrived — `currentColor` cannot override it, and the logo renders invisible on a dark
      page rather than failing loudly
- [x] The avatar always draws something: an initial under the image, and a dead url removes the
      image rather than leaving a gap. Reddit never provides one, and X's markup moves
- [x] X's avatar lookup no longer depends on a single testid — every X avatar is served from
      `/profile_images/`, which is the part that does not change
- [x] The author block moved down to sit with the words, right above the title and text
- [x] Fixed in passing: the media pane collapsed to nothing once it landed in an `auto` grid
      row. Its image is absolutely positioned, so it has no intrinsic height

## Milestone 16 — It has to renew, and the replies have to arrive ✅

- [x] **The channel stopped collecting after ~40 cards and looped for ever.**
      "Have we got enough" was measured against the whole queue, which only
      grows because played cards stay in it. It is now measured against what
      the viewer has not seen
- [x] The player reports unplayed honestly. `length - index` jumps back up
      every time the channel wraps, so a looping player looked well fed
- [x] Forward means the next card you have *not* seen (`nextUnplayedIndex`)
- [x] **Replies were starving content.** They outranked it, and there is
      nearly always a card without replies. Content now comes first while the
      buffer is thin, and replies never take two actions running
- [x] **Most cards never got replies at all.** `busy` and `cooling down` came
      back without `retry`, and the player drops its marker only on a retry —
      so any request that collided with the 10s floor marked that card as
      asked for ever. Every temporary refusal now says retry
- [x] Replies go to the cards the player says are coming up, not to whatever
      sits at the front of the queue
- [x] Toolbar icon: the tile reversed the logo out at 16px into four
      alternating bands. 16 and 32 are now a plain silhouette, 48 and 128
      keep the tile
- [x] Simulated an hour of viewing: 298 cards played, never ran dry, 36 fresh
      cards in hand at the worst point

## Milestone 17 — Verified against the live pages ✅

- [x] **Trends were rank numbers.** A live trend cell starts with its
      position, so `cleanTrendName` returned "1", "2", "3" and every trend
      search was a search for a number. Trends are how the channel finds
      anything beyond one timeline, so this alone kept it circling
- [x] Fixtures for this are copied from the live trending page
- [x] **Played cards are dropped from the queue.** Reopening the player
      replayed the stored backlog from the top, because what it had shown
      lived only in a variable — and the worker saw a full queue and idled
- [x] Verified live, in the browser, against x.com: timeline scroll harvests
      19 distinct posts in 3 passes; a trend search gives 13; a post page
      yields 20 replies with handles, avatars and like counts. The reply
      selectors were never wrong — the retry latch was

## Milestone 18 — The page that outlived its extension ✅

- [x] **Reloading the extension left the open player talking to nothing.**
      Every message threw, the rejection was swallowed as "worker asleep",
      and the player replayed its in-memory queue for ever while the worker
      showed as inactive. Which is exactly what a channel that will not
      renew looks like — and what you get every time you reload the
      extension to pick up a fix
- [x] All messages go through `sendToWorker`, which tells a sleeping worker
      from a dead context and reconnects the page once (`planReconnect`)
- [x] A notice the viewer can read from the sofa when it cannot reconnect
- [x] The HUD says what the feeder is doing: fresh cards and the last action
- [x] The running version is on screen and in both consoles — v0.2.0

## Milestone 20 — The comments actually show up ✅

- [x] **Replies were fetched and never rendered.** The rails are built once
      when the card appears, and replies arrive seconds later — a page load
      behind a ten second floor — so the card you were watching kept the
      empty rails it was born with. The data was in storage the whole time
- [x] `refreshRails` swaps the rails in place: media keeps playing, the
      dwell timer is untouched
- [x] The card on screen is asked about too. It used to be skipped to
      protect its dwell, which meant the first card of every session, and
      every card whose fetch was late, stayed bare
- [x] Look four cards ahead instead of two, since a fetch is slower than a
      short card
- [x] Verified in the browser: a card rendered bare, replies merged in, six
      rails appear and `startedAt` is unchanged

## Milestone 21 — Threads ✅

- [x] A thread is read from the post page during the reply visit: the run of
      articles under the post with the author's own handle, ending at the
      first other voice
- [x] Those parts no longer show up in the rails as replies to the post
- [x] Each part is a page of the card with its own reading time and a `1/n`
      under the text; the author, rails and badge stay put
- [x] → turns the page and only leaves the card after the last one; ←
      goes back a page first
- [x] Capped at eight parts
- [x] `thread` is part of the item schema, and the mock has a four-part
      thread so the layout can be seen without an extension
- [x] Verified in the browser: 1/4 through 4/4, each with its own dwell
      (10.6s, 8.8s, 9.5s, 7.6s), rails intact, and it leaves the card at the
      end

## Milestone 22 — Reading a page that has not drawn yet ✅

- [x] **Collection read the feed before it existed.** `load` fires on the
      shell: measured on a cold X search page, the tab reported complete,
      logged in, account chrome drawn — and zero posts, for another 660ms.
      The visit came back empty and the platform then sat out its cooldown
- [x] This got worse when collection stopped borrowing an already-open tab,
      since every visit is now a cold load
- [x] `waitUntilListReady` polls `page.isListReady` first; X wants an
      article, Reddit a `shreddit-post`
- [x] A feed that never renders says so instead of reporting nothing new
- [x] Coming back to the tab ticks immediately rather than waiting out the
      ten second interval with an empty queue

## Milestone 23 — The missing pictures ✅

- [x] **A post whose body is a link shows its image as a preview card**, not
      a `tweetPhoto`, and the collector only looked for `tweetPhoto`. On a
      live timeline that was 4 of 6 posts with media found; now 6 of 6
- [x] Same three-step lookup for thread parts
- [x] Ruled out on the way: the layout (media never drops below ~240px even
      under a 4000-character post) and image loading (X's CDN serves the
      player fine, and no CSP is declared)

## Milestone 24 — The comments, again, and a channel bug ✅

- [x] **The card on screen was being deleted before its replies arrived.**
      It is marked played the moment it appears; the worker drops played
      cards from the queue; a reply fetch is a page load behind a pacing
      floor. It landed to find `not queued` — which is not retried — so the
      card being watched could never have comments, on X or Reddit
- [x] `playedToReport` holds the on-screen card back until the channel
      moves on; pure, and tested at both ends
- [x] A worker test that models the real message order rather than a tidy
      one, which is why the earlier reply tests all passed
- [x] The logo sits top left as a channel bug: always on, quiet, inside the
      safe area

## Milestone 25 — A page for it ✅

- [x] `docs/` holds a GitHub Pages landing page: what it is, what is on,
      controls, install, and privacy in plain words
- [x] Screenshots are real, rendered from the player rather than drawn
- [x] No webfonts, no CDN, no analytics — a page about an extension that
      makes no network requests should not make any either
- [x] Needs one manual step: **Settings → Pages → Source: `master` / `/docs`**

## Milestone 26 — Ready for the Web Store ✅

- [x] **Dropped `activeTab`**: declared in the manifest, called nowhere in the
      source. Requesting a permission the code never uses invites rejection
      under the narrowest-permissions rule
- [x] `homepage_url` points at the project page
- [x] A real [privacy policy](./docs/privacy.html) at a stable URL, which the
      listing requires: what is read, what is stored on the device, what is
      transmitted (nothing), and why each permission exists
- [x] Store answers versioned in [CHROME-WEB-STORE.md](./CHROME-WEB-STORE.md)
      so the next submission is a paste, not a rewrite
- [x] Upload-ready 1280×800 screenshots, rendered from the player itself
- [x] The two pages now share `docs/site.css`

Still manual, because only the owner can: tick the three data-use
certifications, and set **Settings → Pages → Source: `master` / `/docs`**.

## Milestone 27 — The ad filter was eating the timeline ✅

- [x] **Root cause of both "no images" and "no comments" on X.**
      `placementTracking` stopped meaning "promoted"; X uses it on ordinary
      posts, around the video player. Measured live: the old rule kept
      **2 of 6** posts, the new one keeps **5 of 6**, all five with text and
      a picture. On a video-heavy post it was dropping **3 of 4** replies
- [x] An advert is a post with no timestamp — the signal that still holds,
      and one the collector needs anyway
- [x] `countCards()`: when an extraction comes back empty but the page is
      showing cards, say `markup changed` instead of shrugging. Every
      collector bug here has been silent; this one ran for weeks
- [x] `COLLECTOR_EPOCH`: a changed reading of a page clears the queue and
      the seen-ids list once, so a fix is not hidden behind the cards and
      the ids the bug left behind

## Backlog (not MVP)

- [ ] Instagram collector (re-add `https://www.instagram.com/*` to `host_permissions` with it)
- [ ] Real icons (`icons/` currently holds generated placeholders)
- [ ] Remember playback position across player reloads
