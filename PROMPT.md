Here is a complete, copy-pasteable PROMPT.md structured to guide an AI coding assistant (like Cursor, Windsurf, or Claude Code) through building your Social TV Chrome Extension MVP.
markdown
# Project Specification: Social TV (Browser-Native Chrome Extension)

## 1. Project Overview
Build a serverless, browser-native Chrome Extension (Manifest V3) called **Social TV** that transforms a user's existing authenticated social media feeds into a continuous, full-screen, lean-back television channel.

### Core Constraints & Principles
- **Zero Backend:** No external servers, databases, or user credential storage. Everything runs locally inside the user's Chrome browser.
- **Zero Official APIs:** Do not use paid or rate-limited platform APIs (X API, Instagram Graph API, Reddit API).
- **Session Reuse:** Leverage the user's existing logged-in Chrome sessions. Content collection happens via content scripts reading the rendered DOM of open or background tabs.
- **Platform Agnostic Player:** Collectors normalize platform-specific DOM elements into a unified data schema so the TV player UI remains completely decoupled from the source platform.

---

## 2. Tech Stack & Architecture
- **Extension Standard:** Chrome Manifest V3
- **Language:** Vanilla JavaScript (ES Modules) or TypeScript (keep build tooling minimal—Vite + CRXJS or zero-build ES modules).
- **Storage:** `chrome.storage.local` for the normalized content queue, seen-post history (deduplication), and user preferences.
- **Messaging:** `chrome.runtime.sendMessage` / `chrome.tabs.sendMessage` to coordinate between background workers, content script collectors, and the TV player tab.

### Directory Structure
```text
social-tv/
├── manifest.json
├── src/
│   ├── background/
│   │   └── service-worker.js       # Orchestrates tab polling, queue refills, and state
│   ├── collectors/
│   │   ├── base-collector.js       # Abstract interface for all platform collectors
│   │   ├── x-collector.js          # DOM scraper for x.com
│   │   ├── reddit-collector.js     # DOM scraper for reddit.com
│   │   └── instagram-collector.js  # DOM scraper for instagram.com
│   ├── core/
│   │   ├── schema.js               # Unified MediaItem definition & validation
│   │   ├── deduplicator.js         # Tracks seen post IDs/URLs in chrome.storage.local
│   │   └── queue-manager.js        # FIFO playlist management & low-buffer triggers
│   ├── player/
│   │   ├── player.html             # Fullscreen 10-foot UI view
│   │   ├── player.css              # TV-style typography, dark mode, smooth transitions
│   │   └── player.js               # Playback loop, auto-advance timers, keyboard controls
│   └── popup/
│       ├── popup.html              # Quick launcher ("Start TV"), source toggles, status
│       └── popup.js
└── icons/
```

---

## 3. Data Schema (Normalized Content)
Every platform collector MUST map scraped DOM nodes into this exact JSON structure:

```json
{
  "id": "x_1892347928374",
  "platform": "x",
  "author": {
    "name": "Display Name",
    "handle": "@username",
    "avatarUrl": "https://..."
  },
  "text": "Post body text...",
  "media": [
    {
      "type": "image",
      "url": "https://...",
      "aspectRatio": 1.77
    }
  ],
  "publishedAt": "2026-11-28T15:00:00Z",
  "originalUrl": "https://x.com",
  "collectedAt": 1795878000000
}
```
*Note: Supported `media[].type` values for MVP: `"image"`, `"video"`, `"gif"`, or `"none"` (text-only card).*

---

## 4. Component Specifications

### A. `BaseCollector` (`src/collectors/base-collector.js`)
Define a standard interface that all platform content scripts must implement:
- `extractVisibleItems()`: Queries the current DOM, parses posts into the normalized schema, and returns `MediaItem[]`.
- `scrollAndLoadMore()`: Programmatically scrolls `window.scrollBy(0, window.innerHeight * 2)` to trigger infinite-scroll loading on the host site, waits for network/DOM settle, and returns newly loaded items.
- `isLoggedIn()`: Checks DOM indicators to confirm the user has an active session (returns `boolean`).

### B. Background Orchestrator (`src/background/service-worker.js`)
- Listens for `"REQUEST_MORE_CONTENT"` messages from `player.js` when the queue drops below 10 items.
- Finds existing open tabs for enabled platforms (e.g., `https://x.com`, `https://reddit.com`) or opens pinned/muted background tabs if none exist.
- Injects/triggers the platform collector script, receives normalized items, runs them through `Deduplicator`, and appends new items to `QueueManager`.

### C. TV Player (`src/player/player.html` & `player.js`)
Design a clean, 10-foot television interface optimized for fullscreen viewing and HDMI/Chromecast casting:
- **Layout:** Edge-to-edge dark background (`#0a0a0a`). Left/Center stage displays high-res images or muted/unmuted autoplaying videos; clean overlay or side-panel displays author info, platform badge, and large readable post text.
- **Auto-Advance Logic:**
  - Text-only posts: Display for `8 seconds` (configurable), showing a subtle bottom progress bar.
  - Image posts: Display for `10 seconds` with a subtle Ken Burns slow-zoom effect.
  - Video posts: Play until `ended` event fires (with a max cap of `60 seconds` configurable in settings).
- **Controls (Keyboard & Minimal HUD):**
  - `Right Arrow`: Skip to next item.
  - `Left Arrow`: Previous item.
  - `Space`: Pause / Resume auto-advance timer and video playback.
  - `M`: Mute / Unmute global audio.
  - `F`: Toggle Fullscreen.
  - `O`: Open `originalUrl` in a new tab.

---

## 5. Implementation Roadmap (Build Order)

Execute the build in these sequential milestones. Verify each milestone works before moving to the next:

1. **Milestone 1: Manifest & Skeleton**
   - Create `manifest.json` (permissions: `storage`, `tabs`, `scripting`, `activeTab`; host_permissions for `https://x.com/*`, `https://reddit.com*`, `https://instagram.com*`).
   - Create the popup UI with a **"Launch Social TV"** button that opens `src/player/player.html` in a new tab.
2. **Milestone 2: Player UI & Mock Queue**
   - Build `player.html`, `player.css`, and `player.js` using 5 hardcoded mock `MediaItem` objects (mix of text, image, and video).
   - Implement the progress bar timer, keyboard shortcuts, and smooth crossfade transitions.
3. **Milestone 3: First Collector (`x-collector.js`)**
   - Implement `BaseCollector` and `XCollector` using resilient selectors (`article[data-testid="tweet"]`, `[data-testid="tweetText"]`, `[data-testid="tweetPhoto"] img`).
   - Connect `service-worker.js` to pull live tweets from an open X tab into `QueueManager`.
4. **Milestone 4: Deduplication & Auto-Refill**
   - Implement `Deduplicator` using `chrome.storage.local` (store a rolling window of the last 1,000 seen post IDs).
   - Trigger automatic background scrolling and collection when the player queue has `< 5` unplayed items left.
5. **Milestone 5: Second Platform (`reddit-collector.js`)**
   - Add `RedditCollector` (`shreddit-post` elements) to prove multi-platform interleaving in the TV playlist.

---

## 6. Coding Guidelines
- **Resilient Selectors:** Social networks frequently obfuscate CSS class names. Prefer semantic attributes (`role`, `data-testid`, `aria-label`, tag names like `article`, `video`, `time`) over generated utility classes.
- **Rate-Limit Respect:** Never scroll or scrape aggressively. Add randomized human-like delays (`1500ms–3000ms`) between scroll actions, and pause collection automatically if the TV player tab is closed or inactive.
- **Error Isolation:** Wrap individual post parsing in `try/catch` blocks so one malformed ad or promoted tweet never breaks the entire batch extraction.
Usa el código con precaución.
If you'd like to refine this spec before feeding it to your coding tool, let me know:
• Which platforms you want prioritized first (e.g., X, Reddit, YouTube, Instagram, TikTok)
• Whether you want a vanilla JS zero-build setup or a TypeScript + Vite setup
• If you want me to generate the initial manifest.json and BaseCollector boilerplate right now
