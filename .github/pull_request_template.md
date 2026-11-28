## What

<!-- What changed, and why. Link the TASKS.md milestone if this closes one. -->

## Try this build

Every run of the `build` workflow attaches the extension, and the bot comments the direct
links once CI finishes. To install it:

1. Download **idiotbox-unpacked** from this PR's build comment (or the run's **Artifacts**)
2. Unzip it
3. `chrome://extensions` → **Developer mode** → **Load unpacked** → the `idiotbox` folder
4. Click the Idiotbox icon → **Launch Idiotbox**

<!-- Then say what a reviewer should actually look at in the running extension. -->

**What to look at:** <!-- e.g. "open an x.com tab, launch the player, tweets should appear" -->

## Verification

- [ ] `npm run verify` green (lint, tests, build)
- [ ] Loaded the built extension in Chrome and exercised the change
- [ ] `TASKS.md` updated

<!-- Anything deliberately left out, and why. -->
