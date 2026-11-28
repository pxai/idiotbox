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
src/background/            service worker: tab polling, queue refills
src/collectors/            one DOM reader per platform, all implementing BaseCollector
src/core/                  schema, deduplicator, queue-manager — pure, no chrome.* access
src/player/                the fullscreen TV UI
src/popup/                 launcher + source toggles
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
4. For collector work: open the platform in another tab, logged in, then watch the player and
   the service worker console (`chrome://extensions` → *service worker*).

## Writing collectors

- Extend `BaseCollector`; implement `extractVisibleItems()`, `scrollAndLoadMore()`, `isLoggedIn()`.
- **Resilient selectors only:** `article`, `video`, `time`, `role=`, `data-testid=`, `aria-label=`.
  Never generated utility classes (`.css-1dbjc4n`) — they change weekly.
- **Wrap each post's parse in try/catch** so one promoted/ad/malformed post cannot kill a batch.
  Log and skip; return the posts that did parse.
- **Be gentle.** Randomized 1500–3000 ms delays between scrolls, and stop collecting when the
  player tab is closed or inactive. Never scrape in a loop.
- Emit items through `makeItem()` from `src/core/schema.js` and validate before queueing.
- Keep IDs stable and platform-prefixed (`x_<statusId>`, `reddit_<fullname>`) — dedup depends on it.

## Things not to do

- Do not add a backend, analytics, telemetry, or any outbound request to a non-platform host.
- Do not store or transmit user content anywhere outside `chrome.storage.local`.
- Do not widen `permissions` or `host_permissions` beyond the platforms actually implemented.
- Do not commit `dist/` or `node_modules/`.
- Do not add a `dependencies` entry. New devDependencies need a reason stated in the PR.
- Do not over-engineer: this is an MVP. Prefer one obvious function over an abstraction layer.
