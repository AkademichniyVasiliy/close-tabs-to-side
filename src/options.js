/* Settings page: live shortcut overview + behaviour toggles. */
(function () {
  'use strict';

  var api = globalThis.browser || globalThis.chrome;
  var logic = globalThis.CloseTabsLogic;
  var userAgent = navigator.userAgent || '';
  var isFirefox = /Firefox\//.test(userAgent) || /firefox/i.test(navigator.userAgent || '');
  var isMac = logic.isMacPlatform(navigator);
  var browserName = /Edg\//.test(userAgent) ? 'Edge' : 'Chrome';

  var fmt = logic.formatShortcut;
  var DEFAULTS = {
    'close-tabs-left': isMac ? 'Command+Shift+Left' : 'Alt+Shift+Left',
    'close-tabs-right': isMac ? 'Command+Shift+Right' : 'Alt+Shift+Right'
  };

  function $(id) { return document.getElementById(id); }

  function readShortcutBinding(name) {
    return Promise.resolve(api.commands.getAll()).then(function (commands) {
      var match = commands.filter(function (c) { return c.name === name; })[0];
      return { name: name, bound: !!(match && match.shortcut), shortcut: (match && match.shortcut) || '' };
    });
  }

  function renderShortcut(elementId, info) {
    var el = $(elementId);
    if (info.bound) {
      var formatted = fmt(info.shortcut, isMac);
      el.textContent = 'Current: ' + (formatted || info.shortcut);
      el.classList.remove('is-unset');
    } else {
      el.textContent = 'Not set';
      el.classList.add('is-unset');
    }
  }

  function refreshShortcuts() {
    return Promise.all([
      readShortcutBinding('close-tabs-left'),
      readShortcutBinding('close-tabs-right')
    ]).then(function (results) {
      var left = results[0];
      var right = results[1];
      renderShortcut('left-value', left);
      renderShortcut('right-value', right);
      window.__lastBinding = { left: left, right: right };
      var anyUnset = !left.bound || !right.bound;
      $('unassigned-notice').hidden = !anyUnset;
    }).catch(function () {});
  }

  function openShortcutsPage() {
    var info = logic.shortcutsPageInfo(isFirefox, browserName);
    Promise.resolve(api.tabs.create({ url: info.url })).catch(function () {
      // Some browsers refuse to open their internal pages from an extension.
      // Fall back to showing the instructions in place.
      $('shortcut-hint').textContent = info.hint + ' (' + info.url + ')';
    });
  }

  function initShortcutsUi() {
    var info = logic.shortcutsPageInfo(isFirefox, browserName);
    $('shortcut-hint').textContent = info.hint;
    var leftBtn = $('left-change');
    var rightBtn = $('right-change');
    leftBtn.textContent = info.label;
    rightBtn.textContent = info.label;
    leftBtn.addEventListener('click', openShortcutsPage);
    rightBtn.addEventListener('click', openShortcutsPage);
    refreshShortcuts();
    // Bindings can change while this page is open (user edits them in the
    // shortcut manager and comes back), so refresh when the page regains focus.
    window.addEventListener('focus', refreshShortcuts);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') refreshShortcuts();
    });
  }

  function initPinnedToggle() {
    var checkbox = $('keep-pinned');
    var status = $('saved-status');
    var timer = null;

    Promise.resolve(api.storage.local.get({ keepPinned: true })).then(function (items) {
      checkbox.checked = items.keepPinned !== false;
    });

    checkbox.addEventListener('change', function () {
      var value = checkbox.checked;
      Promise.resolve(api.storage.local.set({ keepPinned: value })).then(function () {
        status.textContent = value ? 'Pinned tabs will be kept.' : 'Pinned tabs will be closed too.';
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () { status.textContent = ''; }, 2500);
      });
    });
  }

  initShortcutsUi();
  initPinnedToggle();
})();
