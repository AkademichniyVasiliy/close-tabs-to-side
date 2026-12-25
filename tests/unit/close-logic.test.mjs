import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The shared helper is a plain UMD script (the project itself is ESM), so load
// it the same way the browser does: evaluate it with a CommonJS `module`.
const libSource = readFileSync(fileURLToPath(new URL('../../src/lib/close-logic.js', import.meta.url)), 'utf8');
const fakeModule = { exports: {} };
new Function('module', 'exports', libSource)(fakeModule, fakeModule.exports);
const logic = fakeModule.exports;

const { selectTabsToClose, formatShortcut, shortcutsPageInfo, isMacPlatform } = logic;

function makeTabs(count, pinnedIndices = []) {
  const pinned = new Set(pinnedIndices);
  return Array.from({ length: count }, (_, i) => ({
    id: 100 + i,
    index: i,
    pinned: pinned.has(i)
  }));
}

test('closes every tab to the left of the current tab', () => {
  const tabs = makeTabs(5);
  // current index 3 -> closes 0,1,2 (farthest first, nearest last)
  assert.deepEqual(selectTabsToClose(tabs, 103, 'left', { keepPinned: false }), [100, 101, 102]);
});

test('closes every tab to the right of the current tab', () => {
  const tabs = makeTabs(5);
  // current index 1 -> closes 4,3,2 (farthest first, nearest last)
  assert.deepEqual(selectTabsToClose(tabs, 101, 'right', { keepPinned: false }), [104, 103, 102]);
});

test('closing order is farthest-first / nearest-last on both sides', () => {
  const tabs = makeTabs(7);
  const left = selectTabsToClose(tabs, 103, 'left', { keepPinned: false });
  const right = selectTabsToClose(tabs, 103, 'right', { keepPinned: false });
  assert.deepEqual(left, [100, 101, 102]);
  assert.deepEqual(right, [106, 105, 104]);
});

test('current tab is never included', () => {
  const tabs = makeTabs(3);
  const left = selectTabsToClose(tabs, 101, 'left', { keepPinned: false });
  const right = selectTabsToClose(tabs, 101, 'right', { keepPinned: false });
  assert.ok(!left.includes(101));
  assert.ok(!right.includes(101));
});

test('first tab has nothing to the left, last tab has nothing to the right', () => {
  const tabs = makeTabs(4);
  assert.deepEqual(selectTabsToClose(tabs, 100, 'left', { keepPinned: false }), []);
  assert.deepEqual(selectTabsToClose(tabs, 103, 'right', { keepPinned: false }), []);
});

test('single tab window returns nothing', () => {
  const tabs = makeTabs(1);
  assert.deepEqual(selectTabsToClose(tabs, 100, 'left'), []);
  assert.deepEqual(selectTabsToClose(tabs, 100, 'right'), []);
});

test('pinned tabs are skipped by default (keepPinned defaults to true)', () => {
  const tabs = makeTabs(6, [0, 1, 4]);
  // current 3, left pinned 0,1 skipped -> only 2
  assert.deepEqual(selectTabsToClose(tabs, 103, 'left'), [102]);
  // right: 5 closeable, 4 pinned -> only 5
  assert.deepEqual(selectTabsToClose(tabs, 103, 'right'), [105]);
  // explicit keepPinned true same result
  assert.deepEqual(selectTabsToClose(tabs, 103, 'left', { keepPinned: true }), [102]);
});

test('keepPinned: false closes pinned tabs too, preserving order', () => {
  const tabs = makeTabs(6, [0, 1, 4]);
  assert.deepEqual(selectTabsToClose(tabs, 103, 'left', { keepPinned: false }), [100, 101, 102]);
  assert.deepEqual(selectTabsToClose(tabs, 103, 'right', { keepPinned: false }), [105, 104]);
});

test('only pinned tabs on a side -> nothing to close', () => {
  const tabs = makeTabs(4, [0, 1, 3]);
  assert.deepEqual(selectTabsToClose(tabs, 102, 'left'), []);
  assert.deepEqual(selectTabsToClose(tabs, 102, 'right'), []);
  assert.deepEqual(selectTabsToClose(tabs, 102, 'left', { keepPinned: false }), [100, 101]);
});

test('works when the tabs array is not sorted by index', () => {
  const tabs = makeTabs(5).reverse();
  assert.deepEqual(selectTabsToClose(tabs, 103, 'left', { keepPinned: false }), [100, 101, 102]);
  assert.deepEqual(selectTabsToClose(tabs, 103, 'right', { keepPinned: false }), [104]);
});

test('unknown current tab id returns nothing', () => {
  const tabs = makeTabs(4);
  assert.deepEqual(selectTabsToClose(tabs, 999, 'left'), []);
  assert.deepEqual(selectTabsToClose(tabs, 999, 'right'), []);
});

test('invalid direction returns nothing', () => {
  const tabs = makeTabs(4);
  assert.deepEqual(selectTabsToClose(tabs, 101, 'up'), []);
  assert.deepEqual(selectTabsToClose(tabs, 101, ''), []);
  assert.deepEqual(selectTabsToClose(tabs, 101, undefined), []);
});

test('handles non-contiguous tab indices (e.g. after tabs were closed)', () => {
  const tabs = [
    { id: 1, index: 0 },
    { id: 2, index: 2 },
    { id: 3, index: 5 },
    { id: 4, index: 9 }
  ];
  assert.deepEqual(selectTabsToClose(tabs, 3, 'left', { keepPinned: false }), [1, 2]);
  assert.deepEqual(selectTabsToClose(tabs, 3, 'right', { keepPinned: false }), [4]);
});

test('big window: all 200 tabs on one side are returned in order', () => {
  const tabs = makeTabs(201);
  const ids = selectTabsToClose(tabs, tabs[200].id, 'left', { keepPinned: false });
  assert.equal(ids.length, 200);
  assert.deepEqual(ids, tabs.slice(0, 200).map((t) => t.id));
});

test('formatShortcut handles typical browser strings', () => {
  assert.equal(formatShortcut('Alt+Shift+Left', false), 'Alt+Shift+←');
  assert.equal(formatShortcut('Alt+Shift+Right', false), 'Alt+Shift+→');
  assert.equal(formatShortcut('Control+Shift+Y', false), 'Ctrl+Shift+Y');
  assert.equal(formatShortcut('Command+Shift+Left', true), '⌘⇧←');
  assert.equal(formatShortcut('Alt+Shift+Left', true), '⌥⇧←');
  // Newer Chrome reports arrow keys as "Left Arrow" / "Right Arrow".
  assert.equal(formatShortcut('Alt+Shift+Left Arrow', false), 'Alt+Shift+←');
  assert.equal(formatShortcut('Alt+Shift+Right Arrow', true), '⌥⇧→');
  assert.equal(formatShortcut('', false), null);
  assert.equal(formatShortcut(undefined, false), null);
});

test('shortcutsPageInfo points at the right browser page', () => {
  assert.equal(shortcutsPageInfo(false, 'Chrome').url, 'chrome://extensions/shortcuts');
  assert.match(shortcutsPageInfo(false, 'Chrome').hint, /pencil/);
  assert.equal(shortcutsPageInfo(true).url, 'about:addons');
  assert.match(shortcutsPageInfo(true).hint, /Manage Extension Shortcuts/);
});

test('isMacPlatform detects macOS platforms', () => {
  assert.equal(isMacPlatform({ platform: 'MacIntel' }), true);
  assert.equal(isMacPlatform({ platform: 'Win32' }), false);
  assert.equal(isMacPlatform({ platform: 'Linux x86_64' }), false);
  assert.equal(isMacPlatform(undefined), false);
});
