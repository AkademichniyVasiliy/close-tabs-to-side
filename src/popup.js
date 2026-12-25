/* Popup: two buttons that close all tabs on one side of the current tab. */
(function () {
  'use strict';

  var api = globalThis.browser || globalThis.chrome;
  var logic = globalThis.CloseTabsLogic;
  var btnLeft = document.getElementById('btn-left');
  var btnRight = document.getElementById('btn-right');
  var statusEl = document.getElementById('status');
  var busy = false;

  function setBusy(value) {
    busy = value;
    btnLeft.disabled = value;
    btnRight.disabled = value;
  }

  function closeTabs(direction) {
    if (busy) return Promise.resolve();
    setBusy(true);
    statusEl.textContent = '';

    return Promise.resolve(api.tabs.query({ active: true, currentWindow: true }))
      .then(function (activeTabs) {
        var current = activeTabs[0];
        if (!current) return { closed: [] };
        return Promise.all([
          Promise.resolve(api.tabs.query({ windowId: current.windowId })),
          Promise.resolve(api.storage.local.get({ keepPinned: true }))
        ]).then(function (results) {
          var tabs = results[0];
          var keepPinned = results[1].keepPinned !== false;
          var ids = logic.selectTabsToClose(tabs, current.id, direction, { keepPinned: keepPinned });
          return removeOneByOne(ids);
        });
      })
      .then(function (result) {
        var count = result.closed.length;
        statusEl.textContent = count
          ? 'Closed ' + count + (count === 1 ? ' tab' : ' tabs') + '.'
          : 'Nothing to close.';
        // In a real popup the window closes right away; if the page is used
        // as a normal tab (tests, or browsers that block window.close) make
        // sure the buttons still work for a second click.
        setBusy(false);
        closePopup();
      })
      .catch(function (error) {
        statusEl.textContent = 'Something went wrong.';
        setBusy(false);
        console.error(error);
      });
  }

  function removeOneByOne(ids) {
    var closed = [];
    return ids.reduce(function (chain, id) {
      return chain.then(function () {
        return Promise.resolve(api.tabs.remove(id)).then(
          function () { closed.push(id); },
          function () { /* tab already gone */ }
        );
      });
    }, Promise.resolve()).then(function () {
      return { closed: closed };
    });
  }

  function closePopup() {
    // In a real popup this closes the popup. When the page is opened as a
    // normal tab (e.g. in tests) close() is simply ignored by the browser.
    try { window.close(); } catch (e) { /* ignore */ }
  }

  function showShortcuts() {
    if (!api.commands || !api.commands.getAll) return;
    var isMac = logic.isMacPlatform(navigator);
    Promise.resolve(api.commands.getAll()).then(function (commands) {
      var left = commands.filter(function (c) { return c.name === 'close-tabs-left'; })[0];
      var right = commands.filter(function (c) { return c.name === 'close-tabs-right'; })[0];
      var leftText = left ? logic.formatShortcut(left.shortcut, isMac) : null;
      var rightText = right ? logic.formatShortcut(right.shortcut, isMac) : null;
      document.getElementById('shortcut-left').textContent = leftText || '';
      document.getElementById('shortcut-right').textContent = rightText || '';
    }).catch(function () {});
  }

  btnLeft.addEventListener('click', function () { closeTabs('left'); });
  btnRight.addEventListener('click', function () { closeTabs('right'); });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closePopup();
  });

  showShortcuts();
})();
