// Start-up, the page's two panes, which account is on show, and keeping up with other tabs.

import { claimKept, clearKept, openDrafts, openFailed, openLastAccount } from '../drafts.js';
import { openFilters } from '../filters.js';
import { openSaving } from '../saving.js';
import { APP_ID, createRegister } from '../schema.js';
import { markLines } from '../wording.js';
import { accountsPane } from './accounts.js';
import { button, el } from './dom.js';
import { failedPane } from './failed.js';
import { createGateway } from './gateway.js';
import { keepingNotice } from './keeping.js';
import { download } from './menu.js';
import { newEntry } from './newentry.js';
import { registerScreen } from './register.js';
import { createSaveUI } from './savebar.js';

const MINUTE = 60 * 1000;

// `env` is the window. `folder` keeps this copy of the app apart from any other on the same web address.
export function startApp({ root, store, env, folder, save = download }) {
  const head = (...more) => el('header', { class: 'top' }, el('h1', {}, 'Finance Register'), ...more);
  const message = (title, ...body) => root.replaceChildren(head(), el('main', { class: 'message' }, el('h2', {}, title), ...body));

  // What is on show: 'first', 'screens', 'unreadable' or nothing.
  let view = '';
  // The parts of the screens, while they are on show.
  let app = null;

  // Made once, whatever screens come and go.
  const channel = typeof env.BroadcastChannel === 'function'
    ? new env.BroadcastChannel(`gonkulator:${APP_ID}:${folder}`) : null;
  const post = () => channel?.postMessage('changed');
  const marks = el('div', { class: 'warnings', role: 'status', hidden: true });
  function tell(lines) {
    marks.hidden = !lines.length;
    marks.replaceChildren(...lines.map(line => el('p', {}, line)),
      ...(lines.length ? [button('Dismiss', () => tell([]), { class: 'button small' })] : []));
  }
  const gateway = createGateway({
    store,
    onData: (next, written) => {
      if (!app) return;
      app.set(next);
      if (written) post();
      app.refresh();
      ui.paint();
    },
    onReadOnly: () => begin(),
    onWarnings: warnings => tell(markLines(warnings)),
    register: () => app?.fileId,
    onOtherRegister: async message => {
      await reload();
      tell([message]);
    },
  });
  const saving = openSaving({
    store, env, folder, download: save, enqueue: gateway.enqueue, notify: post,
    // The old screens are still up while the change is being recorded, so they stop keeping things first.
    forget: () => {
      app?.retire();
      return clearKept(folder);
    },
    left: () => channel?.postMessage('left'),
  });
  const ui = createSaveUI({
    saving, env, download: save, reload: () => reload(), data: () => app?.data() ?? null,
    left: () => startAfresh(),
  });
  saving.onChange(() => ui.paint());
  // For the outline that comes after a while.
  env.setInterval?.(() => ui.paint(), MINUTE);

  function storageError(error) {
    view = '';
    message('This browser’s storage could not be used',
      el('p', {}, String(error?.message ?? error)),
      el('p', {}, 'Nothing was changed. Private windows and blocked site data can cause this.'),
      button('Try again', () => env.location.reload()));
  }

  function unreadable(found) {
    view = 'unreadable';
    const raw = typeof found.raw === 'string' ? found.raw : JSON.stringify(found.raw);
    message('The data on this device cannot be read',
      el('p', {}, found.message),
      el('p', {}, 'It is left as it is, and nothing can be changed here. Download it to keep a copy.'),
      button('Download the stored data', () => save(raw, 'finance-register-unreadable.json'), { class: 'button primary' }),
      el('p', {}, 'To go on, another register can take its place, or it can be removed. Each asks first.'),
      el('div', { class: 'actions' },
        button('Start a new register', () => ui.leaveRegister('new')),
        button('Open another register', () => ui.leaveRegister('another')),
        button('Remove data from this device', () => ui.leaveRegister('remove'), { class: 'button danger' })),
      ui.said);
  }

  function firstRun() {
    view = 'first';
    const problem = el('p', { class: 'problem', role: 'alert' });
    const start = button('Start a new register', async () => {
      start.disabled = true;
      try {
        const made = await store.create(createRegister());
        if (made.ok) post();
        // Another tab may have started one meanwhile.
        if (made.ok || made.code === 'not-empty') await begin();
        else problem.textContent = made.message;
      } catch (error) {
        problem.textContent = `No register was started: ${error?.message ?? error}`;
      }
      start.disabled = false;
    }, { class: 'button primary' });
    message('Welcome',
      el('p', {}, 'A register for each of your accounts, kept on this device.'),
      el('p', {}, 'Already have a saved file, or a register on another device? Open its file, the newest one, rather '
        + 'than starting a new register: two registers started apart cannot be merged.'),
      el('div', { class: 'actions' }, start, button('Open a file', ui.open)),
      el('p', {}, 'Your entries are only in this browser until you save them to a file.'),
      problem, ui.said);
  }

  function screens(loaded) {
    view = 'screens';
    let data = loaded.data;
    const held = new Map();
    let current = null;
    // Before anything kept by this tab is read.
    claimKept(folder, data.fileId);
    // Where each account was last scrolled to. Kept as it happens: by the time the address has changed, the browser
    // may already have jumped to the top. That jump is not the account on show in the address, so it is not kept.
    const scrolled = new Map();
    let currentId = '';
    let drawn = false;
    const accountId = () => (env.location.hash.startsWith('#a/') ? env.location.hash.slice(3) : '');
    const mine = app = {
      fileId: data.fileId,
      // Its register has gone: what finishes late records nothing.
      retire() {
        mine.drafts.retire();
        mine.filters.retire();
        mine.failed.retire();
        mine.lastAccount.retire();
      },
      data: () => data,
      set: next => { data = next; },
      accountId,
      filters: openFilters({ folder }),
      drafts: openDrafts({ folder }),
      lastAccount: openLastAccount({ folder }),
      failed: openFailed({ folder }),
      gateway,
    };

    const accounts = accountsPane(mine);
    const place = el('div', { class: 'place' });
    const main = el('main', { class: 'layout' }, accounts.node, place);
    mine.entry = newEntry(mine);
    mine.added = id => current?.noteAdded(id);
    // What the earlier row at the top of each register had half typed is listed, to be put back.
    for (const account of data.accounts) {
      const held = mine.drafts.get(account.id);
      if (!held) continue;
      mine.failed.add(account.id, { ...held, accountId: account.id }, 'It was typed and not yet added.');
      mine.drafts.remove(account.id);
    }
    const failed = failedPane(mine);

    mine.refresh = () => {
      // Left behind by another tab's change: its parts must not draw over what replaced it.
      if (app !== mine) return;
      const id = accountId();
      if (id && !held.has(id)) held.set(id, registerScreen(mine, id));
      const screen = held.get(id) ?? null;
      if (screen && !screen.refresh()) {
        held.delete(id);
        env.history.replaceState(null, '', env.location.pathname + env.location.search);
        mine.refresh();
        return;
      }
      const changed = screen !== current;
      if (changed) {
        current = screen;
        currentId = screen ? id : '';
        place.replaceChildren(screen?.node ?? el('p', { class: 'note pick' }, 'Choose an account.'));
      } else if (!screen && !place.firstChild) {
        place.replaceChildren(el('p', { class: 'note pick' }, 'Choose an account.'));
      }
      main.classList.toggle('has-register', Boolean(screen));
      accounts.refresh();
      failed.refresh();
      mine.entry.refresh();
      // Last, when the page has its full height. On the first draw the browser's own restoring is left alone.
      if (changed && screen && drawn) env.scrollTo?.(0, scrolled.get(id) ?? 0);
      drawn = true;
    };
    env.onscroll = () => {
      if (current && accountId() === currentId) scrolled.set(currentId, env.scrollY);
    };
    // Shows the data as stored now. What is being typed stays.
    mine.reload = async () => {
      try {
        const found = await store.load();
        // Another register is here now: these screens go, and new ones are built.
        if (found.state === 'ready' && app === mine && found.data.fileId !== mine.fileId) {
          drop();
          await begin();
        } else if (found.state === 'ready' && app === mine) {
          data = found.data;
          mine.refresh();
        }
      } catch {
        // The next write reads the data again, and says if it cannot.
      }
    };
    env.onhashchange = () => mine.refresh();

    const repairs = (loaded.warnings ?? []).map(w => (w.type === 'missingCollection'
      ? `The stored data was missing its list of ${w.collection}; it reads as empty.` : w.message ?? w.type));
    const keeping = keepingNotice(env.navigator?.storage);
    const { buttons, bar } = ui.controls();
    root.replaceChildren(head(buttons), bar, keeping, marks, ui.said, failed.node, mine.entry.button, main);
    tell(repairs);
    mine.refresh();
    return ui.start();
  }

  // Questions and forms about data that has gone.
  const closeDialogs = () => { for (const box of document.querySelectorAll('dialog[open]')) box.close(); };

  async function begin() {
    let loaded;
    try {
      loaded = await store.load();
    } catch (error) {
      app?.entry.destroy();
      storageError(error);
      return;
    }
    // Its window stands outside the page.
    app?.entry.destroy();
    if (loaded.state === 'ready') {
      await screens(loaded);
      return;
    }
    app = null;
    ui.leave();
    if (loaded.state === 'empty') firstRun();
    else unreadable(loaded);
  }

  // Drops the screens of a register that is no longer here. Their address names one of its accounts.
  function drop() {
    closeDialogs();
    app?.entry.destroy();
    app?.retire();
    app = null;
    view = '';
    env.history.replaceState(null, '', env.location.pathname + env.location.search);
  }

  async function startAfresh() {
    drop();
    tell([]);
    ui.reset();
    await begin();
  }

  // The data as stored now, on the screen it calls for.
  async function reload() {
    let loaded;
    try {
      loaded = await store.load();
    } catch {
      return;
    }
    const wanted = loaded.state === 'ready' ? 'screens' : loaded.state === 'empty' ? 'first' : 'unreadable';
    if (wanted !== view) {
      // A review being confirmed is the one that brought the data: it is closing by itself.
      if (wanted !== 'screens') closeDialogs();
      await begin();
    } else if (view === 'screens') {
      await app.reload();
    }
  }

  // Another tab wrote, saved or removed. Nothing is posted from here.
  async function follow(what) {
    if (what === 'left') {
      // This tab's own storage can only be cleared here.
      clearKept(folder, ['sessionStorage']);
      await startAfresh();
    } else {
      await reload();
    }
    if (view === 'screens') await saving.refresh();
  }
  // In turn, so that two messages do not build the screens twice over.
  let following = Promise.resolve();
  channel?.addEventListener('message', event => {
    following = following.then(() => follow(event?.data)).catch(() => {});
  });

  const started = begin().catch(error => message('The app could not start', el('p', {}, String(error?.message ?? error))));
  return { started, saving, channel };
}
