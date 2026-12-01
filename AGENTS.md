# AGENTS.md — Idiotbox

Agent-facing guide for this repo. `CLAUDE.md` points here; this is the single source of truth.
The product spec lives in `PROMPT.md`; the work breakdown in `TASKS.md`. `PROMPT.md` predates the
rename and still calls the project "Social TV" — it is the same thing.

## What this is

A Chrome Manifest V3 extension that reads the user's **already logged-in** social feeds from the
rendered DOM and plays them back as a fullscreen, lean-back TV channel.

Non-negotiable constraints:

- **Zero backend.** No servers, no databases, no credential storage. Everything stays in the browser.
- **Zero official APIs.** No X API, Reddit API or Instagram Graph API — DOM reading only.
- **Session reuse.** Never handle passwords or tokens; rely on the user's existing Chrome session.
- **A session is not a requirement.** Collect whatever a platform shows the public, and require a
  login only where the site itself does. A collector that refuses an anonymous page the site would
  have served is a bug — see Milestone 6 in `TASKS.md`.
- **Platform-agnostic player.** Collectors normalize to the `MediaItem` schema; the player never
  learns which platform an item came from beyond a badge string.

## Stack and conventions

- **Vanilla JavaScript, ES modules, no bundler.** Chrome loads `src/**` as-is; `npm run build`
  stages those files and zips them. Do not add a bundler, TypeScript, or a framework.
- **Zero runtime dependencies.** `package.json` has no `dependencies` and should keep none —
  nothing from npm ships inside the extension. The only devDependencies are ESLint and its two
  helpers; tests use the built-in `node --test`. If you think you need another package, say why
  in the PR instead of adding it silently.
- **Node 22** (`.nvmrc`); **>= 20 required**. ESLint 10 cannot print its findings on Node 18 —
  it uses `util.styleText`, so on 18 it crashes instead of reporting. Run `nvm use` first.
- JSDoc comments on exported functions; no type checker to satisfy.
- 2-space indent, single quotes, semicolons. No linter is configured — match the surrounding file.

## Layout

```text
manifest.json              MV3 manifest (version must match package.json)
src/background/            service worker: finds tabs, injects collectors, fills the queue
src/collectors/            one reader per platform, all extending BaseCollector
src/core/                  schema, playback, queue-manager, deduplicator, playlist, sources,
                           layout — all pure, no chrome.* access
src/player/                the fullscreen TV UI (brand-icons.js is GENERATED — see build:icons)
src/popup/                 launcher + source toggles
src/storage.js             the ONLY module that touches chrome.storage.local
scripts/                   check-manifest.js, build.js (plain node, no deps)
eslint.config.js           flat config
.nvmrc                     Node version
test/                      node:test files, named *.test.js
```

**`src/core/*` must stay pure** — no `chrome.*`, no DOM. That is what makes it unit-testable.
Anything touching `chrome.*` or the DOM belongs in `background/`, `collectors/`, `player/`
or `popup/`, where it is covered by manual checks instead.

## Testing

```bash
npm run lint         # eslint .            (npm run lint:fix to autofix)
npm test             # node --test
npm run build        # manifest check + dist/idiotbox/ + dist/idiotbox-<ver>.zip
npm run verify       # all three — run this before you finish
```

Don't bump the version by hand for an ordinary change. The build numbers itself: the patch is
the commit count, and every merge to `master` is uploaded to the Web Store. Only raise
major.minor in `package.json` and `manifest.json` together, when a release is worth naming. See
[RELEASING.md](./RELEASING.md).

What to test, and what not to:

- **Do** unit-test everything in `src/core/`: schema validation, dedup windowing, queue ordering
  and low-buffer triggers.
- **Do** test collector parsing by feeding a saved HTML fragment to the parse function. Keep
  fixtures tiny and hand-trimmed in `test/fixtures/`; use the parse-a-node seam so no browser
  is needed. Do not add jsdom — pass a fragment-shaped stub, or skip the test.
- **Don't** try to test the player loop, the service worker, or live scraping automatically.
  Those are verified by hand (see below), and mocking the whole `chrome.*` surface costs more
  than it catches.

Every change ends with `npm run verify` green, plus the manual check when you touched
`player/`, `popup/`, `background/` or a collector.

Lint is not optional: `eslint.config.js` is intentionally light (correctness rules, not style),
so a finding is almost always a real mistake. Fix it rather than disabling the rule.

### Manual check (load unpacked)

1. `npm run build`
2. `chrome://extensions` → Developer mode → **Load unpacked** → `dist/idiotbox/`
3. Click the toolbar icon → **Launch Idiotbox**.
4. For player/UI work with no extension context: `player.html?mock=1` plays the mock queue, so it
   runs from any local server. `?empty` forces the empty state and its network picker, and
   `?replies=left|right|off|both` overrides the rail layout.
5. For collector work: open the platform in another tab, logged in, then watch the player and
   the service worker console (`chrome://extensions` → *service worker*).

## The card layout

The post keeps the middle — media, title, body, author and badge — and up to six replies ring it,
three a side. Rules it is easy to break:

- **The best replies go level with the post.** `rankReplies()` sorts by value, then
  `arrangeAround()` places rank 1 and 2 at eye level, 3 and 4 above, 5 and 6 below. An empty slot
  stays in the DOM as a gap: that is what holds the others at their height.
- **No score is not a score of zero.** A platform that gave no numbers sorts last, keeping the
  page's own order among its peers — that order is the platform's idea of relevance.

- **Time a card by how much there is to read.** A one-line post and a long one are both
  "text"; giving them the same seconds means one drags and the other leaves too early.
- **The media pane has no intrinsic height.** Its image is absolutely positioned so tall media
  letterboxes instead of cropping, which means it collapses to nothing in an `auto` grid row.
  It belongs in the flexible row; moving anything into or out of `.content` means checking that.
- **The avatar always draws something.** Platforms are not reliable about handing one over —
  Reddit never does, X's markup moves — so the circle falls back to an initial, and an image
  that fails to load is removed rather than left as a gap where a face should be.
- **`title` is a heading, `text` is the body.** Only the body is justified — a short headline
  stretched across a column looks broken. Reddit fills `title`; X has none and fills `text`.
- **A rail with no replies collapses to zero width.** A card without replies must get the full
  width, not sit in the middle third with two empty columns beside it.
- **The measure is capped in terms of `--text-size`, not `ch`.** `ch` resolves against the root
  font size, which is a fraction of the card's type, so it silently produces a column far too
  narrow. Justified text across a full-width TV screen is miserable to read; around 45-50
  characters is the target.

`src/core/layout.js` owns the configuration and validates it, falling back to defaults on junk —
a broken stored value must never blank the screen.

## A page outlives the extension that served it

Reloading the extension is how you pick up a change, and it **permanently
invalidates the context of every page already open**. `chrome` survives,
`chrome.runtime.id` goes undefined, and every message throws
"Extension context invalidated".

A player left in that state replays its in-memory queue for ever, receives
no storage events, and never wakes the worker — which then shows as
*inactive* on `chrome://extensions`. That is indistinguishable from a
channel that refuses to renew, and it is the state the player is left in
every single time you reload the extension while it is open.

So: **never swallow a message rejection.** `sendToWorker` distinguishes a
sleeping worker (fine, the next tick wakes it) from a dead context (reload
the page once, then say so). Everything the player sends goes through it.

## Fixtures come off the real page

Every scrape test fixture must be copied from the live DOM, not invented
from what the markup ought to look like. A trend cell really arrives as:

```
["1", "·", "Sports · Trending", "Alavés", "Trending with Madrid"]
```

The invented fixtures had no rank line, so `cleanTrendName` returning "1"
passed every test while the channel searched X for "1", "2", "3" — and
trends are the whole mechanism for finding posts beyond one timeline.

Open the page, run the injected function's body in the console, paste what
comes back. It takes two minutes and it is the only way these show up.

## Keeping the channel fed

The whole product is that it never repeats. Two rules carry that, and both
have been broken in ways that looked fine in a mock:

- **"Enough" means unplayed, never queued.** The queue only grows — played
  cards stay in it — so any budget measured against its total size stops
  collection for good once it has ever been reached, and the channel loops.
  `remaining` is the count of cards the player has not shown.
- **The queue is what is left to watch, not a history.** Played cards are
  dropped from it. The player cannot remember across a reload what it
  showed, so keeping them meant every reopen replayed the same backlog from
  the top while the worker, seeing a large queue, decided it had plenty.
- **Replies must never outrank content.** A reply is one page load for one
  card; a content action brings back a dozen. Replies sat above content in
  the priority list, and since there is nearly always a card without
  replies, almost every action went on replies. Simulated over an hour that
  is 49 of 60 actions and a channel empty for 36 minutes of it.

`node --test test/service-worker.test.js` boots the real worker against a
fake `chrome`, which is the only place these show up. Simulate an hour
before believing a pacing change.

## Colour

One accent, defined once per page as `--accent`: GitHub's button green, `#238636`.

- **Small text uses `--accent-text`** (`#3fb950`). The darker green is 4.28:1 on the player's
  background, under the 4.5 small text needs; the lighter one is 7.79:1. Same palette, used the
  way GitHub uses it — bars, tiles and logos in the dark green, counts and flags in the light.
- **Check the ratio before picking a shade**, rather than after someone cannot read it.

## The logo

`icons/app-logo.svg` is the source. Two things are generated from it and committed:

- `src/player/app-logo.js` (`npm run build:logo`) — the artwork as a module, so the popup and
  the player both draw it in **their own** colour. An `<img>` could not: it cannot inherit
  `currentColor`, and the logo would be stuck one shade on a page that is not.
- `icons/icon-*.png` (`node scripts/build-app-icons.js`) — Chrome's toolbar icon is raster
  only, and the bare logo turns to mush at 16px, so the icons reverse it out of a solid tile.
  That script needs ImageMagick and is deliberately **not** part of `npm run build`: CI does
  not have it and does not need it.

A test asserts the module still matches the SVG, because the failure mode otherwise is silent —
edit the SVG, forget to regenerate, and the pages keep showing the old art.

## Settings

`src/core/settings.js` is the whole of what a person can change, and `resolveSettings` is the
only way to read it. Stored values are never trusted: a bad one does not fail loudly, it makes
the channel unwatchable or makes Idiotbox a nuisance to someone else's site.

- **Add a setting to the record, not beside it.** One key, one shape, one validation pass.
- **`LIMITS` are not preferences.** The pacing bounds decide how often we touch a site, so the
  answer cannot be "whatever the slider allows". Out-of-range values are clamped rather than
  rejected, so a stale or hand-edited record still leaves a working channel.
- **Show what is in force, not what was typed.** The options page saves the *resolved* record and
  re-renders from it, so a clamped value snaps back in front of the person.
- **A default must survive its own validation.** There is a test for this; the failure mode is a
  default that is quietly clamped on first read and nobody notices for months.

## The service worker forgets everything

An MV3 service worker is **killed after about 30 seconds of inactivity** and restarted on the
next event with every module-level variable reset. This is not an edge case; it is the normal
state of affairs, and it has already broken the channel once in a way no unit test caught.

- **Anything the worker must know a minute from now goes in `src/core/feed-state.js`**, never in
  a `let`. Presence, pacing history, the topic cursor, cooldowns, the tabs we opened.
- **Presence is a heartbeat, not a latch.** A flag set once by a message is a flag that is false
  for ever after the first restart. The player ticks; each tick refreshes presence; presence
  goes stale on its own when the ticks stop.
- **In-memory is fine only for "right now"** — an action in flight. A restarted worker has none
  by definition.
- **Test it against a fake `chrome`.** `test/service-worker.test.js` boots the real worker and
  restarts it by re-importing the module over the same storage. Pure-module tests cannot see any
  of this.

## A page outlives the extension that served it

Reloading the extension is how you pick up a change, and it **permanently
invalidates the context of every page already open**. `chrome` survives,
`chrome.runtime.id` goes undefined, and every message throws
"Extension context invalidated".

A player left in that state replays its in-memory queue for ever, receives
no storage events, and never wakes the worker — which then shows as
*inactive* on `chrome://extensions`. That is indistinguishable from a
channel that refuses to renew, and it is the state the player is left in
every single time you reload the extension while it is open.

So: **never swallow a message rejection.** `sendToWorker` distinguishes a
sleeping worker (fine, the next tick wakes it) from a dead context (reload
the page once, then say so). Everything the player sends goes through it.

## Fixtures come off the real page

Every scrape test fixture must be copied from the live DOM, not invented
from what the markup ought to look like. A trend cell really arrives as:

```
["1", "·", "Sports · Trending", "Alavés", "Trending with Madrid"]
```

The invented fixtures had no rank line, so `cleanTrendName` returning "1"
passed every test while the channel searched X for "1", "2", "3" — and
trends are the whole mechanism for finding posts beyond one timeline.

Open the page, run the injected function's body in the console, paste what
comes back. It takes two minutes and it is the only way these show up.

## Keeping the channel fed

A queue filled only when it runs dry repeats itself; one filled without limits is a scraper.
Both failures are avoided in the same place: `src/core/feeder.js` decides *what* to do next and
*whether it is allowed yet*, as a pure function, and the service worker only carries it out.

- **"Enough" means unplayed, never queued.** The queue only grows — played
  cards stay in it — so any budget measured against its total size stops
  collection for good once it has ever been reached, and the channel loops.
  `remaining` is the count of cards the player has not shown.
- **The queue is what is left to watch, not a history.** Played cards are
  dropped from it. The player cannot remember across a reload what it
  showed, so keeping them meant every reopen replayed the same backlog from
  the top while the worker, seeing a large queue, decided it had plenty.
- **Replies must never outrank content.** A reply is one page load for one
  card; a content action brings back a dozen. Replies sat above content in
  the priority list, and since there is nearly always a card without
  replies, almost every action went on replies. Simulated over an hour that
  is 49 of 60 actions and a channel empty for 36 minutes of it.

- **Add new collection paths to the policy, not beside it.** A path that calls a site directly,
  on its own timer, is outside the pacing rules and will eventually embarrass us.
- **The ceilings are a backstop, not a target.** In normal running the queue reaches
  `targetQueue` and the feeder idles. If you find yourself raising `maxPerMinute` to make
  something work, the something is wrong.
- **Breadth comes from topics**, rotated. The home timeline is one finite page; a channel fed
  only from it circles back to the same posts. A topic is whatever gives a platform breadth —
  a trend on X, a subreddit on Reddit — and the policy only rotates them, so it neither knows
  nor cares which it is holding. Some cost a page load to discover, some are already known.
- **A topic asks for Top, not Latest.** The point is what people engaged with — which is also
  what makes the reply ranking worth having, since those are the posts with replies worth
  showing.
- **While you are on a post page, take everything.** Replies and self-text come back from one
  visit, because a second page load for the same post is a page load we did not need.
- **A feed recycles its DOM.** X keeps about a screenful and drops what scrolled past, so read
  after *every* scroll pass and keep the union. Reading once at the end of a visit brings back
  three or four posts, which is how the channel ended up repeating.
- **Wait for the page, do not guess at a delay.** A post page draws the post first and the
  thread a moment later. Poll a cheap `isReady` predicate instead of sleeping, and never record
  "nothing here" for a page that had not finished rendering — that is permanent, and wrong.
- **Pace through `collector.pause()`.** Inline timers hide the rules about how we treat other
  people's sites, and make the tests sit through them.

`node --test test/service-worker.test.js` boots the real worker against a fake `chrome`,
which is the only place these show up. Simulate an hour before believing a pacing change.

## A testid means what the site currently uses it for

`placementTracking` marked promoted posts once. It does not now: X puts it
on ordinary posts, around the video player among other things. The ad
filter built on it was deleting the timeline instead of the adverts —
**five of six real posts** on a live feed, and **three of four replies** on
a post whose replies had video. For weeks the channel had almost no fresh X
content, so it replayed old cards; those cards predated the media fix, which
is why "it still does not show images" survived every fix to the image code.

Two rules came out of it:

- **An advert is a post with no timestamp.** That is the signal that still
  holds, and the collector needs a timestamp anyway, so one check does both.
- **A page full of cards that yields nothing is an error, not a quiet
  feed.** `countCards()` counts what the page is showing whenever an
  extraction comes back empty, and the worker says `markup changed` in the
  console and in the player's status line. Every collector bug here has had
  this shape and all of them were silent.

And when a collector's reading of a page changes, bump `COLLECTOR_EPOCH`.
The queue and the seen-ids list both outlive a reload, so without it a bug
outlives its fix: broken cards stay queued, and because their ids are
"seen", the corrected collector never reads those posts again.

## The picture is not always a `tweetPhoto`

A post whose body is a link shows its image as a **preview card**
(`card.layoutLarge.media`), not as `tweetPhoto`. To anyone watching that is
simply "a tweet with text and a picture", and it was being dropped: counted
on a live timeline, the old lookup found the image on 4 of 6 posts that had
one, and the three-step lookup — post photo, then card, then any
non-avatar `pbs.twimg.com` image — finds all 6.

Selectors like this cannot be unit tested. Run the collector's own
`extractVisibleItems` source in the console on a live timeline and count
what comes back, before and after.

## `load` fires on the shell, not on the feed

Both sites are client-rendered: the tab reports `complete`, the account
chrome is up, `isLoggedIn` says yes — and there are no posts yet. Measured
on a cold X search page, the first post appeared **660ms after load**.

So **wait for the page to draw something before reading it**
(`waitUntilListReady`, polling `page.isListReady`). Reading at load time
reads an empty page, reports the platform as having nothing new, and then
sits out the platform cooldown before trying again. The tests default the
fake page to rendered, because a real one is; the tests about waiting
override that.

This matters more since collection stopped borrowing an already-open tab:
every visit is now a cold page load.

## The worker is awake only while you are watching

Nobody should have to guess at this:

- An MV3 service worker is event-driven and Chrome stops it after about
  **30 seconds** idle. Ours stays up because the player pings it every ten.
- The player does **not** ping while its tab is hidden, and presence
  expires after 35 seconds, so collection stops within half a minute of
  tabbing away and resumes when you come back. That is the "no player, no
  scraping" rule, not a bug.
- Chrome also throttles timers in background tabs to about once a minute,
  so the ping would be unreliable there anyway.
- Coming back to the tab beats the interval immediately, because after a
  spell in the background there is nothing in hand.

"Worker inactive" on `chrome://extensions` while the player is open and
*visible* is a real symptom. Inactive while it is hidden is the design.

## A thread is the post, not a reply to it

On X a thread is the author replying to themselves, and the post page lists
those continuations above everyone else's replies. So the run of articles
directly under the post with the same handle is the rest of the post, and
it ends at the first other voice.

- **It comes back from the reply visit.** Same page, same turn on the tab.
- **Thread parts are kept out of the rails.** They are not comments on the
  post; showing them there put the author arguing with themselves beside
  their own words.
- **Each part is a page of the card** (`threadParts`), with its own reading
  time and a quiet `1/n` under the text. The author, the rails and the
  badge belong to the card, not the page.
- **Capped at eight.** A forty-part thread is a blog post, and a channel
  that stops to read one out has stopped being a channel.

## Replies arrive after their card does

A reply fetch is a page load behind a pacing floor; a card can be gone in
six seconds. So replies almost always land *after* the card they belong to
is already on screen, and a card built once and never touched again is a
card you watch with empty rails.

- **The card on screen is held back from the played report.** It is marked
  played the moment it appears, and the worker drops played cards from the
  queue — so reporting it straight away meant its replies, still a page
  load away, arrived to find nothing to attach to (`not queued`, which is
  not retried, so it was never asked again). The card you are actually
  watching was the one card that could never have comments, on either
  platform. `playedToReport` holds it until the channel moves on.
- **`refreshRails(item)` puts them on the card being watched.** Only the
  rails are replaced — the media keeps playing, the Ken Burns pan does not
  jump and the dwell timer is not restarted, which is what made skipping
  the current card look reasonable in the first place.
- **Ask about the card on screen too**, not only the ones coming up, or the
  first card of every session is always bare.
- The mock page exposes `window.__idiotbox` so this can be exercised: render
  a card bare, merge the replies in, watch the rails fill. It is the only
  way to see this one; a unit test cannot and clicking about will not.

## One tab, and it is ours

A tab is unavoidable: X and Reddit render their feeds client-side in a logged-in session, both
refuse to be framed, and an offscreen document cannot host them. Reading the DOM of a real page
is the premise. One is enough, and there is exactly one — pinned, muted, never focused, closed
when the player goes away.

- **Every page visit goes through `useTab(url, options, work)`**, which queues turns on that
  tab. Collection runs the platforms together and a reply fetch can land mid-collection; with a
  tab each, two collectors racing both found none registered and both opened one, which is
  where the extra pages came from. With one tab it would mean scraping a page something else
  had just navigated away.
- **Never a tab the user opened.** Preferring an already-open tab saved a page load and cost
  the user a page scrolling under them while they were reading it.
- **Mute with a follow-up `tabs.update`:** `tabs.create` has no such option, and an autoplaying
  video in a pinned tab nobody asked for is the rudest thing this extension could do.

## Writing collectors

### The two halves, and why

`chrome.scripting.executeScript({ func })` **serializes the function source** and runs it in the
page. A serialized function cannot see its own module: no imports, no module-level constants, no
helpers. Only globals. With no bundler, that split is unavoidable, so each collector has:

- **`page.*` — injected, self-contained.** Reads the DOM, returns plain objects. Not unit-tested;
  only the real site can tell you whether a selector is right, so verify it by hand.
- **`normalize(raw)` — pure.** Maps one raw object to a MediaItem. *This is where logic goes*, and
  it is where the tests go. Returning `null` drops the post.

If you find yourself wanting a helper inside a `page.*` function, inline it. A free identifier
there throws in the page, far from where you wrote it. `test/x-collector.test.js` has a test that
rebuilds each injected function from source to catch exactly that.

- Extend `BaseCollector`; supply `page.isLoggedIn`, `page.extractVisibleItems` and `normalize()`.
  The base class does the injecting, the try/catch per post and the validation.
- **Resilient selectors only:** `article`, `video`, `time`, `role=`, `data-testid=`, `aria-label=`.
  Never generated utility classes (`.css-1dbjc4n`) — they change weekly.
- **Wrap each post's parse in try/catch** so one promoted/ad/malformed post cannot kill a batch.
  Log and skip; return the posts that did parse.
- **Be gentle.** Randomized 1500–3000 ms delays between scrolls, a per-platform cooldown, and no
  collection at all unless the player tab is open *and* visible. Never scrape in a loop. When you
  add a path that can be triggered repeatedly, give it its own floor — "urgent" is not "unlimited".
- **Never navigate a tab the user opened.** Idiotbox navigates only tabs it opened itself (see
  `replyTab` in the service worker). Someone's open x.com tab is theirs, not a scraping surface.
  And remember a tab Idiotbox parked on a post page still matches that platform's URL patterns,
  so it must be excluded from collector tab lookups.
- **A page load per post is expensive.** Fetch replies only for cards about to be shown, one at a
  time, and record the attempt so a post with none is not retried forever.
- Emit items through `makeItem()` from `src/core/schema.js` and validate before queueing.
- Prefer dropping a post to queueing a broken one. X serves timeline video as `blob:` URLs that
  are useless outside that page, so `normalizeXPost` falls back to the poster image — that kind of
  compromise belongs in `normalize()`, with a test.
- Keep IDs stable and platform-prefixed (`x_<statusId>`, `reddit_<fullname>`) — dedup depends on it.
- Return items; do not queue them. `collectAll()` interleaves every platform's batch first, which
  is what stops the channel playing one feed to exhaustion.
- Only ask for a host permission once that platform's collector exists. An unused entry in
  `host_permissions` is a permission warning the user gets nothing for.

## Pull requests

Every PR must let a reviewer **run** the extension, not just read the diff. CI does the work:
the `build` workflow attaches `idiotbox-unpacked` and `idiotbox-zip` to every run and comments the
download links on the PR. Keep `.github/pull_request_template.md`'s "Try this build" section in the
body, and fill in what a reviewer should look at once it is loaded. If you change the build output,
check that comment still points at something installable.

## Things not to do

- Do not add a backend, analytics, telemetry, or any outbound request to a non-platform host.
  That includes webfonts and icon CDNs: bundle the artwork instead, as `build:icons` does.
- Do not store or transmit user content anywhere outside `chrome.storage.local`.
- Do not widen `permissions` or `host_permissions` beyond the platforms actually implemented.
- Do not commit `dist/` or `node_modules/`.
- Do not add a `dependencies` entry. New devDependencies need a reason stated in the PR.
- Do not over-engineer: this is an MVP. Prefer one obvious function over an abstraction layer.
