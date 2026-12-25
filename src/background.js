/*
 * Background script: handles the keyboard commands (and keeps working when
 * the popup is closed). A Chrome service worker loads the shared logic with
 * importScripts(); Firefox loads it as a second background script (see the
 * generated manifest), so the guard below is a no-op there.
 */
var api = globalThis.browser || globalThis.chrome;

if (typeof importScripts === 'function' && typeof globalThis.CloseTabsLogic === 'undefined') {
  importScripts('lib/close-logic.js');
}

var KEEP_PINNED_DEFAULT = true;

function getKeepPinnedSetting() {
  return Promise.resolve(api.storage.local.get({ keepPinned: KEEP_PINNED_DEFAULT })).then(function (items) {
    return items.keepPinned !== false;
  });
}

/**
 * Close the tabs on one side of the currently active tab (in the last
 * focused window). Shared by the popup and the keyboard commands.
 *
 * @param {'left'|'right'} direction
 * @returns {Promise<{closed: number[]}>} ids of the tabs that were closed
 */
function closeTabsToSide(direction) {
  return Promise.resolve(api.tabs.query({ active: true, lastFocusedWindow: true }))
    .then(function (activeTabs) {
      var current = activeTabs[0];
      if (!current || current.id === undefined) return { closed: [] };
      return Promise.all([
        Promise.resolve(api.tabs.query({ windowId: current.windowId })),
        getKeepPinnedSetting()
      ]).then(function (results) {
        var tabs = results[0];
        var keepPinned = results[1];
        var ids = globalThis.CloseTabsLogic.selectTabsToClose(tabs, current.id, direction, { keepPinned: keepPinned });
        return removeOneByOne(ids);
      });
    });
}

/**
 * Close tabs one at a time, in the given order (farthest first, nearest last).
 * Closing them sequentially keeps the browser's "recently closed" stack in a
 * predictable order, so pressing Ctrl+Shift+T repeatedly restores the tabs
 * starting with the one that was next to the current tab.
 */
function removeOneByOne(ids) {
  var closed = [];
  return ids.reduce(function (chain, id) {
    return chain.then(function () {
      return Promise.resolve(api.tabs.remove(id)).then(
        function () {
          closed.push(id);
        },
        function () {
          /* Tab was already closed by the user or another extension. */
        }
      );
    });
  }, Promise.resolve()).then(function () {
    return { closed: closed };
  });
}

api.commands.onCommand.addListener(function (command) {
  if (command === 'close-tabs-left') {
    closeTabsToSide('left');
  } else if (command === 'close-tabs-right') {
    closeTabsToSide('right');
  }
});

// First run: if the browser could not assign either default shortcut (for
// example because another extension already owns it), open the settings page
// so the user sees it right away and can pick a different combination.
api.runtime.onInstalled.addListener(function (details) {
  if (!details || details.reason !== 'install') return;
  Promise.resolve(api.commands.getAll()).then(function (commands) {
    var anyBound = commands.some(function (c) {
      return c.shortcut && (c.name === 'close-tabs-left' || c.name === 'close-tabs-right');
    });
    if (!anyBound) api.runtime.openOptionsPage();
  }).catch(function () {});
});
