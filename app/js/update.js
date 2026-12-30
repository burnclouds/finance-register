// Offline copy and new versions. A new version waits until it is asked for, and the page is reloaded only when
// `blocked()` says nothing would be lost. No DOM here.

// `serviceWorker` is `navigator.serviceWorker`, if there is one. `blocked()` gives the reason not to reload now,
// or ''.
export function openUpdates({ serviceWorker, reload, blocked }) {
  // '' | 'ready' (a new version waits) | 'applying' | 'elsewhere' (it is in use, and this page is the old one).
  let kind = '';
  let message = '';
  let waiting = null;
  // Whether the user pressed in this tab.
  let asked = false;
  const listeners = [];
  const set = (next, why = '') => {
    kind = next;
    message = why;
    for (const run of listeners) run();
  };

  function restart() {
    asked = false;
    const why = blocked();
    // Said first: the browser may still ask before it leaves, and the user may stay.
    set('elsewhere', why);
    if (!why) reload();
  }

  // The new version is in use: reload if it was asked for here, and otherwise only say so.
  function taken() {
    waiting = null;
    if (asked) restart();
    else if (kind !== 'elsewhere') set('elsewhere');
  }

  const inUse = one => one.state === 'activating' || one.state === 'activated';

  function hold(one) {
    waiting = one;
    one.addEventListener('statechange', () => {
      if (waiting !== one) return;
      if (one.state === 'activated') taken();
      else if (one.state === 'redundant') {
        waiting = null;
        asked = false;
        set('');
      }
    });
    set('ready');
  }

  // `update` is false for the first install, which needs no word.
  function watch(one, update) {
    one.addEventListener('statechange', () => {
      if (update && one.state === 'installed' && waiting !== one) hold(one);
    });
  }

  async function start() {
    // Told apart by what was active, not by `controller`, which is null after a forced reload.
    let controlled = Boolean(serviceWorker.controller);
    serviceWorker.addEventListener('controllerchange', () => {
      const was = controlled;
      controlled = true;
      // In the pressing tab the worker itself says when it has activated.
      if (was && !(asked && waiting)) taken();
    });
    const registration = await serviceWorker.register('sw.js', { updateViaCache: 'none' });
    registration.addEventListener('updatefound', () => {
      if (registration.installing) watch(registration.installing, Boolean(registration.active));
    });
    if (registration.installing) watch(registration.installing, Boolean(registration.active));
    if (registration.waiting && registration.active) hold(registration.waiting);
  }
  // Without it the app works as before, only not offline.
  if (serviceWorker) start().catch(() => {});

  return {
    state: () => ({ kind, message }),
    onChange: run => { listeners.push(run); },
    apply() {
      if (kind === 'elsewhere') {
        restart();
        return;
      }
      if (kind !== 'ready') return;
      const why = blocked();
      if (why) {
        set('ready', why);
        return;
      }
      asked = true;
      if (inUse(waiting)) {
        if (waiting.state === 'activated') taken();
        else set('applying');
        return;
      }
      set('applying');
      waiting.postMessage('skip-waiting');
    },
  };
}
