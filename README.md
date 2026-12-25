# Close Tabs to the Left/Right

A small browser extension for Chrome, Edge and Firefox. Click the toolbar icon and pick one of two buttons to close every tab to the left or to the right of the current tab. Keyboard shortcuts are included too.

```
[ ✕  ←  to the left ]      [ to the right  →  ✕ ]
```

## Features

- **Two-button popup** — "to the left" closes every tab left of the current tab, "to the right" closes every tab right of it. Only tabs in the current window are touched; the current tab stays open.
- **Keyboard shortcuts** — defaults are `Alt+Shift+Left` / `Alt+Shift+Right` (`Command+Shift+Left` / `Command+Shift+Right` on macOS). They are real browser commands, so they work in every kind of tab, including new-tab pages and `chrome://` pages.
- **Change or clear the hotkeys** — right-click the toolbar icon → *Options* and use the **Change…** buttons (they open your browser's shortcut manager, where you can rebind the actions to anything or clear the defaults entirely). The settings page always shows the currently active bindings.
- **Keep pinned tabs** — on by default; pinned tabs are skipped. Turn it off in settings to close pinned tabs as well.
- **Proper undo** — closed tabs go into the browser's normal "recently closed" list. Pressing `Ctrl+Shift+T` (macOS: `⌘⇧T`) repeatedly brings them back one at a time, nearest to the current tab first, each in its original position and order.
- **Minimal permissions** — only `storage`. Tab titles/URLs are never read.

## Install

### Chrome / Edge

1. Download `chrome.zip` from the [latest release](../../releases/latest) and unzip it (or run `npm run build` and use `dist/chrome`).
2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (or `dist/chrome`).
4. Optionally pin the icon to the toolbar. Right-click the icon → **Options** to see or change the shortcuts.

Chrome's shortcut page is also reachable directly at `chrome://extensions/shortcuts`.

### Firefox

1. Download `firefox.xpi` from the [latest release](../../releases/latest) (or run `npm run build` and use `dist/firefox.xpi`).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `firefox.xpi`.

Temporary add-ons are removed when Firefox restarts. For a permanent install the `.xpi` has to be signed through [addons.mozilla.org](https://addons.mozilla.org/developers/) (or load it with `npx web-ext run --source-dir dist/firefox` during development).

Firefox shortcuts are edited from the Add-ons Manager: click the gear icon (⚙) → **Manage Extension Shortcuts**. The settings page's **Change…** buttons open the Add-ons Manager for you.

## Usage

- **Popup:** click the toolbar icon, then click **to the left** or **to the right**.
- **Keyboard:** press `Alt+Shift+←` / `Alt+Shift+→` (defaults).
- **Settings:** right-click the toolbar icon → **Options** (Chrome) / **Manage Extension** (Firefox, then the options/preferences entry). Settings include the live shortcut list, buttons that open the shortcut manager, and the *Keep pinned tabs* toggle.
- **Undo:** `Ctrl+Shift+T` (`⌘⇧T`) restores the most recently closed tab; press it again for the next one. Tabs closed to the left come back starting with the one nearest the current tab, then outward; the same applies to the right side. Each restored tab returns to its original position, so repeating the shortcut restores the strip to its exact previous layout.

## How it behaves in edge cases

| Situation | Result |
| --- | --- |
| Current tab is the first tab, "to the left" | Nothing to close, no error |
| Current tab is the last tab, "to the right" | Nothing to close, no error |
| Only pinned tabs on that side (default setting) | Pinned tabs stay |
| *Keep pinned tabs* is off | Pinned tabs on that side are closed too |
| A tab disappears while closing | Remaining tabs are still closed |
| Multiple windows | Only the current window is affected |

Closing is done one tab at a time, farthest first and nearest last, using `tabs.remove`. That order is what makes repeated `Ctrl+Shift+T` restore tabs nearest-first.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Remembers the *Keep pinned tabs* setting. |

No host permissions, no background network access, no analytics. The commands API needs no permission.

## Development

Requirements: Node.js 18+ and npm.

```sh
npm install
npm run icons      # regenerate src/icons/*.png (already committed)
npm run build      # -> dist/chrome, dist/firefox, dist/chrome.zip, dist/firefox.xpi
npm run test:unit  # pure logic tests (node:test)
npm run test:lint  # web-ext lint on the Firefox build
npm run test:chrome   # Playwright end-to-end tests
npm run test:firefox  # Selenium end-to-end tests
npm test           # build + all of the above
```

End-to-end tests use locally installed Chrome and Firefox and open real browser windows (extensions cannot be loaded into headless browsers by the drivers used here). The Chrome suite needs Playwright's bundled Chromium (`npx playwright install chromium`) because branded Chrome 137+ no longer accepts `--load-extension`. The Firefox suite uses Selenium's geckodriver (downloaded automatically on first run by selenium-manager).

### Test coverage

- **Unit (17 tests):** tab selection for both directions, pinned-tab handling, edge positions, unsorted/non-contiguous indices, invalid input, large windows, shortcut formatting, per-browser shortcut page info.
- **Chrome e2e (17 checks):** both popup buttons against real tabs; pinned tabs kept and, with the toggle off, closed; first/last/middle positions; default command shortcuts registered with Chrome; the exact command handler for both directions; the recently-closed stack ordering and restoring behaviour used by `Ctrl+Shift+T` (left and right); options page live bindings, hint text, hotkey button opening `chrome://extensions/shortcuts`, *Keep pinned tabs* persistence.
- **Firefox e2e (9 checks):** `.xpi` loads as a temporary add-on; options page shows the default bindings and the Add-ons Manager hint; *Keep pinned tabs* persists across reload; both commands registered with Firefox and bound to `Alt+Shift+Left`/`Alt+Shift+Right`; popup buttons close tabs on the left and on the right; empty side is a no-op.
- **Lint:** `web-ext lint` reports 0 errors, 0 warnings, 0 notices.

A note on `Ctrl+Shift+T`: the automated undo checks drive `chrome.sessions`, which is the very stack the browser pops when `Ctrl+Shift+T` is pressed (the test build adds the `sessions` permission for this; the shipped build does not request it). The real key combination is handled by the browser itself and cannot be injected by the automation drivers, so it is verified through that stack rather than synthetic key presses.

### Project layout

```
src/
  manifest.base.json   shared manifest (MV3, commands, popup, options)
  background.js        keyboard command handlers
  popup.html/.css/.js  the two-button toolbar popup
  options.html/.css/.js settings page
  lib/close-logic.js   shared pure logic (UMD: browser script, SW importScripts, Node)
  icons/               generated PNG icons
scripts/
  build.mjs            builds dist/chrome and dist/firefox + zip/xpi packages
  make-icons.mjs       dependency-free PNG icon generator
tests/
  unit/                node:test unit tests
  e2e/                 chrome.test.mjs (Playwright), firefox.test.mjs (Selenium)
```

## License

MIT — see [LICENSE](LICENSE).
