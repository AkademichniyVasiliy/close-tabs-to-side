// End-to-end smoke tests for the Firefox build (dist/firefox.xpi), driven by
// Selenium against the locally installed Firefox. The add-on is installed
// temporarily, the same way about:debugging does it, so it works on release
// Firefox without signing.
//
// Run: npm run build && npm run test:firefox
import { Builder, By, until } from 'selenium-webdriver';
import firefox from 'selenium-webdriver/firefox.js';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const xpiPath = join(root, 'dist', 'firefox.xpi');
const profileDir = mkdtempSync(join(tmpdir(), 'ctts-firefox-'));
const ADDON_ID = 'close-tabs-to-side@akademichniyvasiliy.github.io';

if (!existsSync(xpiPath)) {
  throw new Error('dist/firefox.xpi is missing. Run "npm run build" first.');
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

const log = process.argv.includes('--verbose') ? console.log : () => {};

/**
 * Find the moz-extension:// origin of the temporary add-on. Firefox keeps the
 * mapping add-on id -> random UUID in the pref "extensions.webextensions.uuids",
 * which is persisted in the profile's prefs.js. Reading that file avoids
 * about:debugging, which WebDriver refuses to open.
 */
async function findExtensionBaseUrl(driver, addonId) {
  const prefsPath = join(profileDir, 'prefs.js');
  for (let attempt = 0; attempt < 50; attempt++) {
    if (existsSync(prefsPath)) {
      try {
        const text = readFileSync(prefsPath, 'utf8');
        const match = text.match(/user_pref\("extensions\.webextensions\.uuids",\s*"(.*)"\);/);
        if (match) {
          const map = JSON.parse(JSON.parse('"' + match[1] + '"'));
          if (map[addonId]) {
            log('  moz-extension origin for', addonId, '->', map[addonId]);
            return 'moz-extension://' + map[addonId];
          }
        }
      } catch (error) {
        log('  could not parse prefs.js yet:', error.message);
      }
    }
    await driver.sleep(200);
  }
  return null;
}

/** Locate the geckodriver downloaded by selenium-manager (if present). */
function findGeckodriver() {
  const base = join(homedir(), '.cache', 'selenium', 'geckodriver');
  if (!existsSync(base)) return null;
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (/^geckodriver(\.exe)?$/.test(entry.name)) found.push(p);
    }
  };
  walk(base);
  found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return found[0] || null;
}

const firefoxOptions = new firefox.Options();
firefoxOptions.addArguments('-profile', profileDir, '-no-remote');
const geckodriverPath = findGeckodriver();
let driver;
if (geckodriverPath) {
  // Firefox 138+ only allows system access (needed to open moz-extension://
  // pages from WebDriver) when geckodriver is started with this flag.
  const service = new firefox.ServiceBuilder(geckodriverPath).addArguments('--allow-system-access').build();
  driver = firefox.Driver.createSession(firefoxOptions, service);
} else {
  // First run on a fresh machine: selenium-manager downloads geckodriver.
  driver = await new Builder().forBrowser('firefox').setFirefoxOptions(firefoxOptions).build();
}

function runAsync(script, ...args) {
  return driver.executeAsyncScript(
    'const cb = arguments[arguments.length - 1];\n' + script,
    ...args
  );
}

// Firefox extensions are not allowed to open data: URLs in tabs, so test pages
// are served from a throw-away local HTTP server; the request path is the title.
const testServer = createServer((req, res) => {
  const title = decodeURIComponent(req.url.replace(/^\//, '')) || 'test';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<title>${title}</title><h1>${title}</h1>`);
});
await new Promise((resolve) => testServer.listen(0, '127.0.0.1', resolve));
const pagesBase = `http://127.0.0.1:${testServer.address().port}/`;

try {
  const id = await driver.installAddon(xpiPath, true);
  log('  installed temporary add-on, id:', id);
  assert.equal(id, ADDON_ID);
  pass('Firefox accepts the .xpi as a temporary add-on');

  const base = await findExtensionBaseUrl(driver, id);
  assert.ok(base, 'could not find the moz-extension origin of the add-on');
  await driver.get(base + '/options.html');
  pass('extension pages are reachable (options.html found)');

  // ---- options page ------------------------------------------------------
  await driver.wait(until.elementLocated(By.id('left-value')), 8000);
  await driver.wait(
    async () => /Current:|Not set/.test(await driver.findElement(By.id('left-value')).getText()),
    5000
  );
  const leftText = await driver.findElement(By.id('left-value')).getText();
  const rightText = await driver.findElement(By.id('right-value')).getText();
  log('  options bindings:', leftText, '|', rightText);
  assert.match(leftText, /Alt\+Shift\+\u2190/);
  assert.match(rightText, /Alt\+Shift\+\u2192/);
  pass('Firefox reports the default shortcuts Alt+Shift+Left/Right');

  const hint = await driver.findElement(By.id('shortcut-hint')).getText();
  assert.match(hint, /Add-ons Manager/);
  pass('options page points Firefox users at the Add-ons Manager shortcut editor');

  // Toggle keep-pinned and check persistence.
  const checkbox = await driver.findElement(By.id('keep-pinned'));
  assert.equal(await checkbox.isSelected(), true);
  await checkbox.click();
  await driver.wait(async () => (await driver.findElement(By.id('saved-status')).getText()).length > 0, 5000);
  const storedValue = await runAsync("browser.storage.local.get({ keepPinned: true }).then(v => cb(v.keepPinned), e => cb('ERR ' + e));");
  assert.equal(storedValue, false);
  await driver.get(base + '/options.html');
  await driver.wait(until.elementLocated(By.id('keep-pinned')), 5000);
  assert.equal(await driver.findElement(By.id('keep-pinned')).isSelected(), false);
  pass('keep-pinned toggle is saved in Firefox storage and survives a reload');
  // Put it back to the default for the rest of the run.
  await driver.findElement(By.id('keep-pinned')).click();
  await driver.sleep(300);

  // ---- commands are registered ------------------------------------------
  const commands = await runAsync("browser.commands.getAll().then(c => cb(c), e => cb('ERR ' + e));");
  log('  commands:', JSON.stringify(commands));
  assert.ok(Array.isArray(commands));
  const left = commands.find((c) => c.name === 'close-tabs-left');
  const right = commands.find((c) => c.name === 'close-tabs-right');
  assert.ok(left && right, 'both commands registered in Firefox');
  assert.equal(left.shortcut, 'Alt+Shift+Left');
  assert.equal(right.shortcut, 'Alt+Shift+Right');
  pass('both commands are registered with Firefox with the default shortcuts');

  // ---- helpers for the popup tests ---------------------------------------
  // Tab ids are used instead of titles: the shipped extension intentionally
  // has no "tabs" permission, so Firefox hides titles from it.
  async function tabIds() {
    return runAsync(`
      browser.tabs.query({ currentWindow: true }).then(
        tabs => cb(tabs.sort((a, b) => a.index - b.index).map(t => t.id)),
        e => cb('ERR ' + e));
    `);
  }
  async function waitForIds(expected) {
    let now;
    for (let i = 0; i < 40; i++) {
      now = await tabIds();
      if (JSON.stringify(now) === JSON.stringify(expected)) return;
      await driver.sleep(150);
    }
    throw new Error('Tabs did not settle. Expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(now));
  }
  async function createTestTabs(names) {
    // Tabs are opened in the foreground so Firefox loads them and knows their
    // titles, then focus returns to the tab that was active before.
    return runAsync(`
      const names = arguments[0];
      const base = arguments[1];
      (async () => {
        const [owner] = await browser.tabs.query({ active: true, currentWindow: true });
        const ids = [];
        for (const n of names) {
          const tab = await browser.tabs.create({ url: base + encodeURIComponent(n), active: true });
          ids.push(tab.id);
          await new Promise(r => setTimeout(r, 200));
        }
        await browser.tabs.update(owner.id, { active: true });
        cb({ ids, ownerId: owner.id });
      })().catch(e => cb('ERR ' + e));
    `, names, pagesBase);
  }

  // ---- popup: close to the left -----------------------------------------
  // The WebDriver-controlled tab is the options page at index 0. Create F0, F1
  // after it, then move them in front of it so the current tab has two tabs
  // on its left.
  const tabsF = await createTestTabs(['F0', 'F1']);
  assert.ok(tabsF && Array.isArray(tabsF.ids), 'could not create test tabs: ' + JSON.stringify(tabsF));
  const moved = await runAsync("browser.tabs.move(arguments[0], { index: 0 }).then(() => cb('ok'), e => cb('ERR ' + e));", tabsF.ids);
  assert.equal(moved, 'ok');

  // Turn the current tab into the popup page. A real toolbar popup is exactly
  // this: an extension page acting on the active tab.
  await driver.get(base + '/popup.html');
  await driver.wait(until.elementLocated(By.id('btn-left')), 8000);
  const buttonCount = await driver.executeScript("return document.querySelectorAll('button.action').length;");
  assert.equal(buttonCount, 2, 'popup has exactly two action buttons');
  await driver.executeScript("document.getElementById('btn-left').click();");
  await waitForIds([tabsF.ownerId]);
  pass('left button closes F0 and F1 (to the left of the current tab) in Firefox');
  const status = await driver.executeScript("return document.getElementById('status').textContent;");
  log('  popup status after closing:', JSON.stringify(status));

  // Clicking again with nothing on the left is a harmless no-op.
  await driver.sleep(300);
  await driver.executeScript("document.getElementById('btn-left').click();");
  await driver.sleep(500);
  assert.deepEqual(await tabIds(), [tabsF.ownerId]);
  pass('Firefox: nothing to the left -> no tabs closed, no error');

  // ---- popup: close to the right ----------------------------------------
  const tabsG = await createTestTabs(['G0', 'G1']);
  assert.ok(tabsG && Array.isArray(tabsG.ids), 'could not create test tabs: ' + JSON.stringify(tabsG));
  await waitForIds([tabsF.ownerId, ...tabsG.ids]);
  await driver.executeScript("document.getElementById('btn-right').click();");
  await waitForIds([tabsF.ownerId]);
  pass('right button closes G0 and G1 (to the right of the current tab) in Firefox');
} catch (error) {
  fail('firefox e2e', error);
} finally {
  await driver.quit().catch(() => {});
  testServer.close();
  try {
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    /* temp dir, fine to leave behind */
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) process.exit(1);
