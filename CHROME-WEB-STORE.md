# Chrome Web Store submission

The answers the dashboard asks for, kept here so they are versioned and can be pasted
again on the next submission rather than rewritten from memory. Everything below is
checked against the code; if the code changes, change this too.

**Privacy policy URL:** <https://pxai.github.io/idiotbox/privacy.html>
**Homepage URL:** <https://pxai.github.io/idiotbox/> (also `homepage_url` in the manifest)

## Single purpose

> Idiotbox plays the social feeds the user is already signed in to as a fullscreen,
> automatically advancing, lean-back channel — a television for your own timeline. Its
> single purpose is presentation: it reads posts from the rendered pages of X and Reddit
> in the user's own browser session and shows them one at a time, full screen, with their
> replies and threads. It does not post, reply, message, follow, or modify those sites in
> any way, and it sends nothing anywhere.

## Permission justifications

### `storage`

> Used for `chrome.storage.local` only. It holds the queue of posts waiting to be shown,
> the user's settings (which sources are on, timing, mute) and a small amount of pacing
> state, so the channel survives the service worker being suspended and restarted. All of
> it stays on the device; nothing is synced or transmitted.

### `tabs`

> While the channel is playing, the extension opens one pinned, muted tab of its own on a
> supported site, waits for it to finish loading (`tabs.onUpdated` status), reads the
> rendered page, and closes it (`tabs.remove`) when playback stops. `tabs.get` and
> `tabs.query` are used to confirm that its own tab still exists and is still on the
> expected URL before reading it, so it never reads or disturbs a tab the user opened
> themselves. Both sites render their feeds client-side and refuse to be framed, so a real
> tab is the only way to read them.

### `scripting`

> `chrome.scripting.executeScript` injects small extraction functions into the extension's
> own tab on x.com and reddit.com. They read the already-rendered posts, replies and
> thread parts — text, author, timestamp and image URLs — and return them to the
> extension. The functions are bundled in the package; no remote code is ever loaded or
> executed.

### Host permissions (`x.com`, `twitter.com`, `reddit.com`)

> These are the only sites the extension can display, so they are the only hosts it
> requests. It needs to load a feed or post page from them in its own tab and run its
> extraction functions there to read the content the user is already able to see while
> signed in. No other hosts are requested, and the extension makes no request to any
> server of its own — there is no backend.

### `activeTab` — removed

Declared in the manifest but never called anywhere in the source. Requesting a permission
the code does not use invites rejection under the narrowest-permissions rule, so it was
removed rather than justified. Do not add it back without a caller.

## Data practices

Declare **no data collected**. Posts are read from pages the user is already viewing, kept
in local extension storage on their own device, and discarded as they are watched. Nothing
is transmitted: there is no server, no analytics, no telemetry, no advertising and no
third party of any kind.

All three certifications hold, and only the owner can tick them:

- not sold or transferred to third parties outside the approved use cases — there is
  nowhere to send anything;
- not used or transferred for any purpose unrelated to the single purpose above;
- not used or transferred to determine creditworthiness or for lending purposes.

## Listing assets

Screenshots live in [`docs/media/`](./docs/media) and are real captures of the player,
not mockups:

| file | size | what it shows |
|---|---|---|
| `store-1.png` | 1280×800 | an X post with its replies in the rails — **upload ready** |
| `store-2.png` | 1280×800 | a Reddit post with a picture — **upload ready** |
| `player-x.png`, `player-reddit.png` | 1440×810 | the same two shots for the website |

The store accepts 1280×800 or 640×400, so `store-1.png` and `store-2.png` go up as they
are. Regenerate them with the mock queue and reduced motion, so nothing is caught
mid-fade:

```bash
python3 -m http.server 8809 --bind 127.0.0.1 &
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless --disable-gpu --hide-scrollbars --force-prefers-reduced-motion \
  --window-size=1280,800 --virtual-time-budget=4000 \
  --screenshot=docs/media/store-1.png \
  "http://127.0.0.1:8809/src/player/player.html?mock=1&replies=around"
```

A larger `--virtual-time-budget` lands on a later card: 4000 gives the X post, 30000 the
Reddit one.

The manifest description is 105 characters, inside the 132-character limit.
