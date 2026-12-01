# Releasing

## Version numbers

Nobody types the version. A build ships as `major.minor.patch`:

- **major.minor** comes from `package.json` (and `manifest.json`, which must match). Raise it
  by hand when a release is worth naming.
- **patch** is the number of commits on HEAD's first-parent line. On `master` that adds one
  per merged pull request. Every merge therefore builds a version higher than the last,
  which is what the Chrome Web Store requires.

`npm run build` prints the version and stamps it into `dist/idiotbox/manifest.json` and the
zip name. The source `manifest.json` doesn't change. See `scripts/version.js`.

Raising major.minor resets nothing. Going from `0.3.40` to `0.4.0` in `package.json` makes the
next build `0.4.41`, which is still higher.

## Publishing on merge

Each push to `master` runs the `release` job in `.github/workflows/build.yml`. It uploads the
zip the build job tested to the Chrome Web Store and submits it for review. The store
publishes it once the review passes.

Until the five secrets below exist, the job logs a notice and succeeds without uploading.

### One-time setup

The Web Store API can't create an item, so the first version has to be uploaded in the
Developer Dashboard. That's already done.

1. **Google Cloud project.** At <https://console.cloud.google.com>, create a project, then go to
   *APIs & Services → Library* and enable **Chrome Web Store API**.
2. **OAuth consent screen.** Choose *External* and fill in the app name and contact email. Skip
   scopes. Add your own Google account under *Test users*.
3. **OAuth client.** Go to *Credentials → Create credentials → OAuth client ID* and pick type
   **Web application**. Add `https://developers.google.com/oauthplayground` as an authorized
   redirect URI. Keep the client ID and secret.
4. **Refresh token.** At <https://developers.google.com/oauthplayground>:
   - Open the gear and tick *Use your own OAuth credentials*, then enter the ID and secret.
   - Enter the scope `https://www.googleapis.com/auth/chromewebstore` and choose *Authorize APIs*.
   - Sign in with the account that owns the item.
   - Choose *Exchange authorization code for tokens* and copy the **refresh token**.
5. **IDs.** In the Developer Dashboard (<https://chrome.google.com/webstore/devconsole/>):
   - The **publisher ID** is under *Publisher → Settings*.
   - The **extension ID** is the 32-character item ID shown for Idiotbox.
6. **Secrets.** In GitHub, go to *Settings → Environments → New environment* and create one
   named `chrome-web-store`. Add these environment secrets:

   | secret | value |
   |---|---|
   | `CWS_CLIENT_ID` | OAuth client ID |
   | `CWS_CLIENT_SECRET` | OAuth client secret |
   | `CWS_REFRESH_TOKEN` | the refresh token from step 4 |
   | `CWS_PUBLISHER_ID` | publisher ID |
   | `CWS_EXTENSION_ID` | extension ID |

   Optionally, add yourself as a *required reviewer* on the environment. Each release then
   waits for your click.

The publishing Google account needs 2-step verification turned on.

### If a release fails

- **Upload ended as FAILED.** The usual cause is a version that isn't higher than the one
  already in the store. Check that the build job checked out full history (`fetch-depth: 0`),
  and that nobody uploaded a higher version by hand.
- **Could not get an access token.** The refresh token was revoked or has expired. Refresh
  tokens for an OAuth app still in *Testing* expire after 7 days, so publish the consent
  screen ("In production") to stop that. Then repeat step 4.
- **Publish refused.** The response is in the job log. If the item's visibility was changed in
  the dashboard, publish once by hand there, then the API works again.
