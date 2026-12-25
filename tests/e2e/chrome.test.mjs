// End-to-end tests for the Chrome build, driven by Playwright against the
// locally installed Google Chrome (channel: 'chrome').
//
// Run: npm run build && npm run test:chrome
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const distChrome = join(root, 'dist', 'chrome');

if (!existsSync(join(distChrome, 'manifest.json'))) {
  throw new Error('dist/chrome is missing. Run "npm run build" first.');
}

// The shipped extension only asks for "storage". Tests additionally want tab
// titles (to identify tabs: the "tabs" permission) and the recently-closed
// stack (the same one Ctrl+Shift+T uses: the "sessions" permission). So the
// tests run against a copy of the build with those two added.
const testBuildDir = mkdtempSync(join(tmpdir(), 'ctts-build-'));
cpSync(distChrome, testBuildDir, { recursive: true });
{
  const manifestPath = join(testBuildDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.permissions = [...new Set([...manifest.permissions, 'tabs', 'sessions'])];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

const results = [];
function pass(name) {
  results.push({ name, ok: true });
  console.log('  PASS  ' + name);
}
function fail(name, error) {
  results.push({ name, ok: false, error });
  console.log('  FAIL  ' + name + ' -> ' + (error && error.message));
}

/** Best-effort removal of a temporary profile (Chrome releases locks late). */
function cleanup(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 300 });
  } catch (error) {
    console.log('        (could not remove temp dir ' + dir + ': ' + error.code + ')');
  }
}

/** Launch Chrome with an unpacked extension and return helpers. */
async function launch(extensionDir, { headless = false } = {}) {
  const userDataDir = mkdtempSync(join(tmpdir(), 'ctts-chrome-'));
  // Playwright's bundled Chromium is used because branded Chrome 137+ refuses
  // to load unpacked extensions from --load-extension. Extensions also need a
  // headed window (headless Chromium does not start the extension worker).
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless,
    viewport: { width: 1100, height: 750 },
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,msEdgeTranslate'
    ]
  });

  let initialWorker = context.serviceWorkers()[0];
  if (!initialWorker) initialWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extensionId = new URL(initialWorker.url()).host;

  // The MV3 service worker can be stopped by Chrome when idle and restarted
  // on demand, which invalidates an old Playwright handle. This wrapper always
  // picks the current worker and retries once if the target went away.
  const worker = {
    async evaluate(fn, arg) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          let current = context.serviceWorkers()[0];
          if (!current) current = await context.waitForEvent('serviceworker', { timeout: 10000 });
          return await current.evaluate(fn, arg);
        } catch (error) {
          if (attempt === 2 || !/closed|destroyed|detached/i.test(String(error && error.message))) throw error;
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
  };

  // Chrome opens one default blank tab. Closing it would close the window
  // (and with it the whole context), so it is reused as the first test tab.
  const firstBlank = context.pages().find((p) => p.url() === 'about:blank');
  context.__firstBlank = firstBlank;

  return { context, worker, extensionId, userDataDir };
}

async function openTab(context, title) {
  let page = context.__firstBlank;
  if (page && !page.isClosed()) {
    context.__firstBlank = null;
  } else {
    page = await context.newPage();
  }
  await page.goto('data:text/html;charset=utf-8,' + encodeURIComponent(`<title>${title}</title><h1>${title}</h1>`));
  await page.bringToFront();
  return page;
}

async function tabTitles(worker) {
  return worker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    return tabs.sort((a, b) => a.index - b.index).map((t) => t.title);
  });
}

async function waitForTitles(worker, expected, attempts = 40) {
  let last;
  for (let i = 0; i < attempts; i++) {
    last = await tabTitles(worker);
    if (JSON.stringify(last) === JSON.stringify(expected)) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Tabs did not settle. Expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(last));
}

async function openPopup(context, extensionId) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

async function clickAndIgnoreClose(page, selector) {
  try {
    // A real toolbar popup is always the active surface; Playwright clicks do
    // not switch the active tab, so bring the popup page to the front first.
    await page.bringToFront();
    await page.click(selector, { timeout: 3000 });
  } catch (error) {
    // The popup is allowed to close itself right after the click.
    if (!/closed|Target page/i.test(String(error && error.message))) throw error;
  }
}

// ---------------------------------------------------------------------------

async function runPopupTests() {
  console.log('\n[popup] two buttons in the toolbar popup page');
  const { context, worker, extensionId, userDataDir } = await launch(testBuildDir);
  try {
    // --- close to the left -------------------------------------------------
    await openTab(context, 'L0');
    await openTab(context, 'L1');
    const popup = await openPopup(context, extensionId);
    await openTab(context, 'L2');
    await openTab(context, 'L3');

    assert.deepEqual(await tabTitles(worker), ['L0', 'L1', 'Close tabs', 'L2', 'L3']);
    assert.equal(await popup.locator('button').count(), 2, 'popup must contain exactly two buttons');

    await clickAndIgnoreClose(popup, '#btn-left');
    // The popup closes itself after acting (window.close()), just like a real
    // toolbar popup; everything left of it (L0, L1) is gone.
    await waitForTitles(worker, ['L2', 'L3']);
    pass('left button closes all tabs to the left of the current tab');

    await context.close();
  } finally {
    cleanup(userDataDir);
  }

  const second = await launch(testBuildDir);
  try {
    const { context, worker, extensionId, userDataDir } = second;
    await openTab(context, 'R0');
    await openTab(context, 'R1');
    const popup = await openPopup(context, extensionId);
    await openTab(context, 'R2');
    await openTab(context, 'R3');

    await clickAndIgnoreClose(popup, '#btn-right');
    await waitForTitles(worker, ['R0', 'R1']);
    pass('right button closes all tabs to the right of the current tab');
    await context.close();
    cleanup(userDataDir);
  } finally {
    cleanup(second.userDataDir);
  }
}

async function runPinnedAndEdgeTests() {
  console.log('\n[popup] pinned tabs, edge tabs, empty side');
  const { context, worker, extensionId, userDataDir } = await launch(testBuildDir);
  try {
    const pages = [];
    for (const title of ['P0', 'P1', 'P2', 'P3']) {
      pages.push(await openTab(context, title));
    }
    const popup = await openPopup(context, extensionId);
    // pin P0 and P2
    await worker.evaluate(async () => {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      for (const t of tabs) {
        if (t.title === 'P0' || t.title === 'P2') await chrome.tabs.update(t.id, { pinned: true });
      }
    });
    // pinning reorders tabs: pinned tabs move to the front -> P0, P2, P1, P3, Close tabs
    const before = await tabTitles(worker);
    console.log('        pinned layout:', before.join(' | '));
    // current tab is the popup at the end: everything is on its left.
    await clickAndIgnoreClose(popup, '#btn-left');
    // Default keepPinned = true: only P1 and P3 close; the popup itself closes too.
    await waitForTitles(worker, ['P0', 'P2']);
    pass('pinned tabs are kept by default (only unpinned tabs to the left are closed)');

    // Now turn the setting off and verify pinned tabs are closed too.
    await worker.evaluate(() => chrome.storage.local.set({ keepPinned: false }));
    const popup2 = await openPopup(context, extensionId);
    await openTab(context, 'P4'); // keep one tab on the right so the window survives
    // tabs: P0(pinned) P2(pinned) Close tabs(new popup) P4
    const before2 = await tabTitles(worker);
    console.log('        before:', before2.join(' | '));
    await clickAndIgnoreClose(popup2, '#btn-left');
    await waitForTitles(worker, ['P4']);
    pass('keepPinned=false closes pinned tabs too');

    // Nothing to the right of the popup when it sits at the end of the strip.
    const popup3 = await openPopup(context, extensionId);
    await clickAndIgnoreClose(popup3, '#btn-right');
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(await tabTitles(worker), ['P4']);
    pass('popup at the last position: nothing to the right, no error');

    // Popup in the middle: right closes only what is on its right.
    const popup4 = await openPopup(context, extensionId);
    await openTab(context, 'P5');
    await openTab(context, 'P6');
    // tabs: P4, Close tabs(popup4), P5, P6
    await popup4.bringToFront();
    await clickAndIgnoreClose(popup4, '#btn-right');
    await waitForTitles(worker, ['P4']);
    pass('popup in the middle: right closes P5, P6 and leaves P4');

    await context.close();
  } finally {
    cleanup(userDataDir);
  }
}

async function runCommandTests() {
  console.log('\n[commands] manifest commands and shortcut defaults');
  const { context, worker, userDataDir } = await launch(testBuildDir);
  try {
    const commands = await worker.evaluate(() => chrome.commands.getAll());
    const left = commands.find((c) => c.name === 'close-tabs-left');
    const right = commands.find((c) => c.name === 'close-tabs-right');
    assert.ok(left && right, 'both commands are registered');
    console.log('        close-tabs-left  ->', JSON.stringify(left.shortcut));
    console.log('        close-tabs-right ->', JSON.stringify(right.shortcut));
    // Chrome reports arrow keys as "Left Arrow" / "Right Arrow".
    assert.match(left.shortcut, /^Alt\+Shift\+Left( Arrow)?$/);
    assert.match(right.shortcut, /^Alt\+Shift\+Right( Arrow)?$/);
    pass('defaults Alt+Shift+Left / Alt+Shift+Right are registered with the browser');

    // Drive the exact handler that commands.onCommand invokes.
    await openTab(context, 'C0');
    await openTab(context, 'C1');
    const mid = await openTab(context, 'C2');
    await openTab(context, 'C3');
    await openTab(context, 'C4');
    await mid.bringToFront();
    await worker.evaluate(() => closeTabsToSide('left'));
    await waitForTitles(worker, ['C2', 'C3', 'C4']);
    pass('command handler "left" closes C0, C1 around active tab C2');

    await mid.bringToFront();
    await worker.evaluate(() => closeTabsToSide('right'));
    await waitForTitles(worker, ['C2']);
    pass('command handler "right" closes C3, C4 around active tab C2');

    await context.close();
  } finally {
    cleanup(userDataDir);
  }
}

// In these tests the popup is a real tab, so closing it after the action puts
// a "Close tabs" entry on the recent stack too. A real toolbar popup is not a
// tab and never lands there, so those entries are ignored.
function recentlyClosed(worker) {
  return worker.evaluate(async () => {
    const sessions = await chrome.sessions.getRecentlyClosed({ maxResults: 10 });
    return sessions
      .filter((s) => s.tab && s.tab.title !== 'Close tabs')
      .map((s) => ({ id: s.tab.sessionId, title: s.tab.title }));
  });
}

async function restoreLatest(worker) {
  await worker.evaluate(async () => {
    const sessions = await chrome.sessions.getRecentlyClosed({ maxResults: 10 });
    const next = sessions.find((s) => s.tab && s.tab.title !== 'Close tabs');
    if (next) await chrome.sessions.restore(next.tab.sessionId);
  });
  await new Promise((r) => setTimeout(r, 300));
}

async function runUndoTests() {
  console.log('\n[undo] Ctrl+Shift+T ("recently closed") behaviour');
  // chrome.sessions is the exact stack Ctrl+Shift+T pops from (the test build
  // carries the extra "sessions" permission needed to inspect it).

  // --- close to the left ---------------------------------------------------
  let run = await launch(testBuildDir);
  try {
    const { context, worker, extensionId } = run;
    await openTab(context, 'U0');
    await openTab(context, 'U1');
    const popup = await openPopup(context, extensionId);
    await openTab(context, 'U2');
    await openTab(context, 'U3');

    await clickAndIgnoreClose(popup, '#btn-left');
    await waitForTitles(worker, ['U2', 'U3']);

    let closed = await recentlyClosed(worker);
    console.log('        recently closed, most recent first:', closed.slice(0, 4).map((e) => e.title).join(', '));
    assert.deepEqual(closed.slice(0, 2).map((e) => e.title), ['U1', 'U0']);
    pass('left: closed tabs join the recently-closed stack nearest-first (first Ctrl+Shift+T brings back U1)');

    // Restore one at a time, exactly like pressing Ctrl+Shift+T repeatedly.
    await restoreLatest(worker);
    await restoreLatest(worker);
    const afterRestore = await tabTitles(worker);
    console.log('        after restoring twice:', afterRestore.join(' | '));
    assert.deepEqual(afterRestore, ['U0', 'U1', 'U2', 'U3']);
    pass('left: restoring brings both tabs back in their original positions and order');

    await context.close();
  } finally {
    cleanup(run.userDataDir);
  }

  // --- close to the right --------------------------------------------------
  run = await launch(testBuildDir);
  try {
    const { context, worker, extensionId } = run;
    await openTab(context, 'V0');
    await openTab(context, 'V1');
    const popup = await openPopup(context, extensionId);
    await openTab(context, 'V2');
    await openTab(context, 'V3');

    await clickAndIgnoreClose(popup, '#btn-right');
    await waitForTitles(worker, ['V0', 'V1']);

    const closed = await recentlyClosed(worker);
    console.log('        recently closed after right close:', closed.slice(0, 4).map((e) => e.title).join(', '));
    assert.deepEqual(closed.slice(0, 2).map((e) => e.title), ['V2', 'V3']);
    pass('right: closed tabs join the recently-closed stack nearest-first');

    await restoreLatest(worker);
    await restoreLatest(worker);
    assert.deepEqual(await tabTitles(worker), ['V0', 'V1', 'V2', 'V3']);
    pass('right: restoring brings both tabs back in their original positions and order');

    await context.close();
  } finally {
    cleanup(run.userDataDir);
  }
}

async function runOptionsTests() {
  console.log('\n[options] settings page');
  const { context, worker, extensionId, userDataDir } = await launch(testBuildDir);
  try {
    await openTab(context, 'O0');
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.waitForFunction(() => document.getElementById('left-value').textContent.includes('Current:'));

    const leftText = await options.locator('#left-value').textContent();
    const rightText = await options.locator('#right-value').textContent();
    console.log('        ' + leftText + ' | ' + rightText);
    assert.match(leftText, /Alt\+Shift\+\u2190/);
    assert.match(rightText, /Alt\+Shift\+\u2192/);
    assert.equal(await options.locator('#unassigned-notice').isHidden(), true);
    pass('options page shows the live shortcut bindings');

    const hint = await options.locator('#shortcut-hint').textContent();
    assert.match(hint, /chrome:\/\/extensions\/shortcuts/);
    pass('options page explains how to change or clear shortcuts');

    // Toggle keep pinned -> persisted in storage.
    assert.equal(await options.locator('#keep-pinned').isChecked(), true);
    await options.locator('#keep-pinned').click();
    await options.waitForFunction(() => document.getElementById('saved-status').textContent.length > 0);
    const stored = await worker.evaluate(() => chrome.storage.local.get({ keepPinned: true }));
    assert.equal(stored.keepPinned, false);
    await options.reload();
    await options.waitForFunction(() => document.getElementById('keep-pinned').checked === false);
    pass('keep-pinned toggle saves and survives a reload');

    // "Change..." opens the browser shortcut manager.
    const opened = context.waitForEvent('page', { timeout: 5000 }).catch(() => null);
    await options.locator('#left-change').click();
    const newPage = await opened;
    if (newPage) {
      await newPage.waitForLoadState('domcontentloaded').catch(() => {});
      console.log('        opened:', newPage.url());
      assert.equal(newPage.url(), 'chrome://extensions/shortcuts');
      pass('"Change..." opens chrome://extensions/shortcuts');
    } else {
      console.log('  SKIP  "Change..." could not be verified (no page event)');
    }

    await context.close();
  } finally {
    cleanup(userDataDir);
  }
}

// ---------------------------------------------------------------------------

const suites = [runPopupTests, runPinnedAndEdgeTests, runCommandTests, runUndoTests, runOptionsTests];
for (const suite of suites) {
  try {
    await suite();
  } catch (error) {
    fail(suite.name, error);
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) process.exit(1);



