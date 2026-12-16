# Build and install Heynote — My Local

This build packages your modified Heynote as **My Local**. It keeps the application name `Heynote.app` and bundle identifier `com.heynote.app`, so you can replace the existing app and continue using its settings and notes. A configured custom notes directory is retained.

## Build the DMG

Run these commands from the repository on the Mac where you will use the app:

```sh
nvm use
npm ci
npm run build:mac:local
```

The repository's `.nvmrc` selects Node 24. Install that version with `nvm install` if needed. You can skip `npm ci` when dependencies already match `package-lock.json`.

The script uses your Node installation's architecture: `arm64` with native Node on Apple Silicon or `x64` on Intel. It reuses the Electron runtime installed by `npm ci`, verifies its version and architecture, and builds a single-architecture DMG. The app is ad-hoc signed for local use, without Apple Developer credentials or Apple notarization. Nothing is published to GitHub.

The local version is `<package base version>-my-local.<build number>`; any existing prerelease suffix is replaced. For package version `2.9.1` and the default build number `1`, the expected Apple Silicon artifact is:

```text
release/my-local/2.9.1-my-local.1/Heynote_My_Local_2.9.1-my-local.1_arm64.dmg
```

For a later local build, choose a positive integer:

```sh
HEYNOTE_LOCAL_BUILD_NUMBER=2 npm run build:mac:local
```

This produces version `2.9.1-my-local.2` when the package version is still `2.9.1`. The DMG filename and output directory follow that version; Intel filenames end in `_x64.dmg`.

## Replace the installed app

1. Quit the running Heynote with **Cmd+Q**. Closing its window alone may leave the app running.
2. If you want a backup before replacing it, copy `~/Library/Application Support/Heynote/` somewhere safe. If you use a custom notes directory, copy that directory as well. You can also keep a copy of the existing `Heynote.app` for rollback.
3. Open the generated DMG in Finder.
4. Drag **Heynote.app** onto **Applications** and choose **Replace** when prompted.
5. Eject the DMG and launch **Heynote** from Applications.
6. Open **Heynote → About Heynote** and confirm the version includes `my-local` and the **My Local** label. Settings also identifies the local build.
7. Confirm your existing notes and settings are present. Try **Cmd+B → Base64 Encode** on disposable text, or open **Sign JWT / Verify JWT** through the command palette.

The local build uses the existing application data location; replacing the app bundle does not require moving your notes. macOS may ask you to approve opening this locally built, non-notarized app.

## Updating your local build

My Local builds use manual updates. Automatic update checks, downloads, and installation are disabled for these builds so an upstream release cannot replace your modifications. Your saved update preferences are not changed.

To update, build another DMG and repeat the replacement steps above. Keep the `Heynote.app` name and application identity unchanged when customizing the packaging configuration.

## Verify a packaged build

The packaged-app smoke test launches the built app with a temporary profile. It checks the local version label, disabled update actions, preserved saved preferences, General settings, inline Base64 encoding and undo, and JWT signing against an independent signature calculation.

After building on Apple Silicon, run:

```sh
HEYNOTE_TEST_PORT=3349 HEYNOTE_LOCAL_APP="$PWD/release/my-local/2.9.1-my-local.1/mac-arm64/Heynote.app" \
  npx playwright test tests/playwright/local-build-e2e.spec.js --project=electron --workers=1
```

Adjust the version and app directory to match your build. Choose another `HEYNOTE_TEST_PORT` if that port is in use. This test does not replace your installed app or use your personal notes. It also checks the Compare workspace and verifies that native menu shortcuts cannot modify the note behind it.
