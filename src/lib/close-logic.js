/*
 * Pure helpers shared by the popup, the background script and the unit tests.
 * Written as a tiny UMD module so it can be loaded as a classic <script>,
 * via importScripts() in a Chrome service worker, as a Firefox background
 * script, or required from Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CloseTabsLogic = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isPinnedFilter(keepPinned) {
    return function (tab) {
      return !(keepPinned && tab.pinned);
    };
  }

  /**
   * Decide which tabs to close and in what order.
   *
   * @param {Array<{id: number, index: number, pinned?: boolean}>} tabs
   *        All tabs of the current window (any order).
   * @param {number} currentTabId  The tab the action applies to.
   * @param {'left'|'right'} direction
   * @param {{keepPinned?: boolean}} [options]  keepPinned defaults to true.
   * @returns {number[]} Tab ids in closing order: farthest tab first, the tab
   *          next to the current one last. Closing the nearest tab last means
   *          the browser's "reopen closed tab" (Ctrl+Shift+T) brings back the
   *          closest tab first.
   */
  function selectTabsToClose(tabs, currentTabId, direction, options) {
    if (direction !== 'left' && direction !== 'right') return [];
    if (!Array.isArray(tabs)) return [];

    var keepPinned = !options || options.keepPinned !== false;
    var current = null;
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].id === currentTabId) {
        current = tabs[i];
        break;
      }
    }
    if (!current) return [];

    var side = tabs.filter(function (tab) {
      if (tab.id === current.id) return false;
      var onSide = direction === 'left' ? tab.index < current.index : tab.index > current.index;
      return onSide && isPinnedFilter(keepPinned)(tab);
    });

    side.sort(function (a, b) {
      var da = Math.abs(a.index - current.index);
      var db = Math.abs(b.index - current.index);
      // Far away first, nearest last (stable tie-break on id for determinism).
      return db - da || a.id - b.id;
    });

    return side.map(function (tab) {
      return tab.id;
    });
  }

  function isMacPlatform(navigatorLike) {
    var platform = (navigatorLike && navigatorLike.platform) || '';
    return /Mac|iPhone|iPad|iPod/i.test(platform);
  }

  /**
   * Turn a browser shortcut string such as "Alt+Shift+Left" into a compact,
   * readable label such as "Alt+Shift+←" (or "⌘⇧←" on macOS).
   * Returns null for an empty/unset shortcut.
   */
  function formatShortcut(shortcut, isMac) {
    if (!shortcut || typeof shortcut !== 'string') return null;
    var parts = shortcut.split('+').map(function (p) {
      return p.trim();
    }).filter(Boolean);
    if (!parts.length) return null;

    var key = parts.pop();
    // Newer Chrome versions report arrow keys as "Left Arrow" etc.
    var arrow = { 'Left Arrow': '←', 'Right Arrow': '→', 'Up Arrow': '↑', 'Down Arrow': '↓' };
    var specialKey =
      key === 'Left' ? '←' : key === 'Right' ? '→' : key === 'Up' ? '↑' : key === 'Down' ? '↓' : arrow[key] || (key === 'Space' ? 'Space' : key);
    var specialKeyForMac = key === 'Space' ? 'Space' : specialKey;

    if (!isMac) {
      var modifierMap = { Ctrl: 'Ctrl', Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Command: 'Cmd', MacCtrl: 'Ctrl', Search: 'Search' };
      var modsPlain = parts.map(function (p) {
        return modifierMap[p] || p;
      });
      return modsPlain.concat([specialKey]).join('+');
    }

    var macSymbols = { Ctrl: '⌃', Control: '⌃', MacCtrl: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘', Search: '⌘' };
    var mods = parts.map(function (p) {
      return macSymbols[p] || p;
    });
    return mods.join('') + specialKeyForMac;
  }

  /** Which page the "change shortcut" buttons should open. */
  function shortcutsPageInfo(isFirefox, browserName) {
    if (isFirefox) {
      return {
        url: 'about:addons',
        label: 'Open Add-ons Manager',
        hint:
          'In the Add-ons Manager, click the gear icon (⚙) in the top-right corner and choose ' +
          '"Manage Extension Shortcuts". Find "Close Tabs to the Left/Right", then click the pencil ' +
          'next to each action to change it, or press Backspace to clear it.'
      };
    }
    var name = browserName || 'Chrome';
    return {
      url: 'chrome://extensions/shortcuts',
      label: 'Open shortcut settings',
      hint:
        'On the ' + name + ' shortcuts page (' + 'chrome://extensions/shortcuts' + '), find "Close Tabs to the Left/Right" ' +
        'and click the pencil next to an action to change its shortcut, or Delete/Backspace to clear it.'
    };
  }

  return {
    selectTabsToClose: selectTabsToClose,
    formatShortcut: formatShortcut,
    isMacPlatform: isMacPlatform,
    shortcutsPageInfo: shortcutsPageInfo
  };
});
