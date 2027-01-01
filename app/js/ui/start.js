// Start-up, the page's two panes, which account is on show, and keeping up with other tabs.

import { today } from '../draft.js';
import { openDriveSetup } from '../drive.js';
import { claimKept, clearKept, openAside, openDrafts, openFailed, openImports, openLastAccount, openLastImport, openSetup, openStatements } from '../drafts.js';
import { openFilters } from '../filters.js';
import { openCalculatorState } from '../calculators.js';
import { openSaving } from '../saving.js';
import { APP_ID, createRegister, notRecordedThen } from '../schema.js';
import { openUpdates } from '../update.js';
import { markLines } from '../wording.js';
import { accountsPane } from './accounts.js';
import { budgetScreen } from './budget.js';
import { categoriesScreen } from './categories.js';
import { payeesScreen } from './payees.js';
import { paycheckDialog } from './paycheckform.js';
import { paychecksScreen } from './paychecks.js';
import { calculatorsButton } from './calculators.js';
import { button, el } from './dom.js';
import { failedPane } from './failed.js';
import { helpLink } from './helplink.js';
import { historyScreen } from './history.js';
import { importScreen } from './importing.js';
import { createGateway } from './gateway.js';
import { keepingNotice } from './keeping.js';
import { matchingScreen } from './matching.js';
import { download } from './menu.js';
import { newEntry } from './newentry.js';
import { createPrinter } from './print.js';
import { reconcileScreen } from './reconcile.js';
import { recurringScreen } from './recurring.js';
import { registerScreen } from './register.js';
import { createSaveUI } from './savebar.js';
import { setupScreen } from './setup.js';
import { updateNotice, versionBox } from './update.js';

const MINUTE = 60 * 1000;

// `env` is the window. `folder` keeps this copy of the app apart from any other on the same web address.
export function startApp({ root, store, env, folder, save = download }) {
  const head = (...more) => el('header', { class: 'top' }, el('h1', {}, 'Finance Register'), ...more);
  const message = (title, ...body) => {
    version.reset();
    root.replaceChildren(head(), update, el('main', { class: 'message' }, el('h2', {}, title), ...body,
      el('p', {}, helpLink('Help', { class: 'button' })), version.node));
  };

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
  // Only the site's own settings file is read here; Google is not asked for anything until a Drive button is pressed.
  const drive = openDriveSetup({
    fetch: env.fetch && ((...args) => env.fetch(...args)),
    google: () => env.google,
    ...(env.driveScript && { loadScript: env.driveScript }),
  });
  // On the first screen, for a second device.
  let firstDrive = null;
  drive.onChange(() => {
    if (view === 'first' && firstDrive) firstDrive.hidden = drive.state() !== 'on';
    else ui.paint();
  });
  const saving = openSaving({
    store, env, folder, download: save, enqueue: gateway.enqueue, notify: post, drive,
    // The old screens are still up while the change is being recorded, so they stop keeping things first.
    forget: () => {
      app?.retire();
      return clearKept(folder);
    },
    left: () => channel?.postMessage('left'),
  });
  // `inTheWay` is asked only once a button is pressed, by when everything it looks at is there.
  const updates = openUpdates({
    serviceWorker: env.navigator?.serviceWorker, reload: () => env.location.reload(), blocked: () => inTheWay(),
    online: () => env.navigator?.onLine !== false,
  });
  const update = updateNotice(updates);
  const version = versionBox(updates);
  const ui = createSaveUI({
    saving, env, download: save, version, reload: () => reload(), data: () => app?.data() ?? null,
    left: () => startAfresh(),
    importFile: () => app?.startImport(''),
  });
  saving.onChange(() => ui.paint());
  const printer = createPrinter({ env, build: () => app?.printView() });
  // Why the page must not be reloaded now, or ''.
  function inTheWay() {
    if (gateway.busy() || ui.busy()) return 'Something is still being opened or saved. Try again when it has finished.';
    if (document.querySelector('dialog[open]')) return 'Close the open window first.';
    return app?.unkept?.() ?? '';
  }
  // For the outline that comes after a while, and for a page left open over New Year.
  let year = '';
  env.setInterval?.(() => {
    ui.paint();
    if (app && app.today().slice(0, 4) !== year) {
      year = app.today().slice(0, 4);
      app.refresh();
    }
  }, MINUTE);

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
        button('Replace all data', () => ui.replaceAll()),
        button('Remove data from this device', () => ui.leaveRegister('remove'), { class: 'button danger' })),
      ui.said);
  }

  function firstRun() {
    view = 'first';
    const problem = el('p', { class: 'problem', role: 'alert' });
    // A new register, and then on to what was asked for.
    const startNew = async (pressed, then) => {
      pressed.disabled = true;
      try {
        const made = await store.create(createRegister());
        if (made.ok) post();
        // Another tab may have started one meanwhile.
        if (made.ok || made.code === 'not-empty') {
          await begin();
          then?.();
        } else problem.textContent = made.message;
      } catch (error) {
        problem.textContent = `No register was started: ${error?.message ?? error}`;
      }
      pressed.disabled = false;
    };
    const start = button('Start a new register', () => startNew(start), { class: 'button primary' });
    const startImport = button('Import a bank file', () => startNew(startImport, () => app?.startImport('')));
    firstDrive = button('Open from Google Drive', () => ui.driveOpen(), { hidden: drive.state() !== 'on' });
    message('Welcome',
      el('p', {}, 'A register for each of your accounts, kept on this device.'),
      el('p', {}, 'Already have a saved file, or a register on another device? Open its file, the newest one, rather '
        + 'than starting a new register: two registers started apart cannot be merged.'),
      el('div', { class: 'actions' }, start, startImport, button('Open a file', ui.open), firstDrive),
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
    const accountId = () => (/^#[ar]\//.test(env.location.hash) ? env.location.hash.slice(3) : '');
    // Which screen is beside the accounts: an account's ID, its reconciling ('#r/ID'), the budget, recurring, the bank import,
    // history, the budget setup, transfer matching, or ''.
    const wide = env.matchMedia?.('(min-width: 900px)');
    const screenKey = () => {
      if (env.location.hash === '' && wide?.matches) return '#budget';
      if (/^#setup\/\d{4}\/budget$/.test(env.location.hash)) return '#setup';
      return ['#budget', '#history', '#recurring', '#import', '#setup', '#match', '#payees', '#paychecks', '#categories'].includes(env.location.hash) || env.location.hash.startsWith('#r/')
      ? env.location.hash : accountId();
    };
    const keeping = keepingNotice(env.navigator?.storage, store, data.fileId);
    const mine = app = {
      store,
      fileId: data.fileId,
      // Its register has gone: what finishes late records nothing.
      retire() {
        wide?.removeEventListener?.('change', layoutChanged);
        mine.drafts.retire();
        mine.filters.retire();
        mine.failed.retire();
        mine.statements.retire();
        mine.imports.retire();
        mine.setup.retire();
        mine.matching.retire();
        mine.aside.retire();
        mine.lastAccount.retire();
        mine.lastImport.retire();
        mine.calculators.retire();
      },
      data: () => data,
      set: next => { data = next; },
      // This device's date; a test gives the clock.
      today: () => today(env.now?.()),
      accountId,
      filters: openFilters({ folder }),
      drafts: openDrafts({ folder }),
      lastAccount: openLastAccount({ folder }),
      lastImport: openLastImport({ folder }),
      failed: openFailed({ folder }),
      statements: openStatements({ folder }),
      imports: openImports({ folder }),
      setup: openSetup({ folder }),
      matching: openSetup({ folder, name: 'match' }),
      aside: openAside({ folder, fileId: data.fileId }),
      hash: () => env.location.hash,
      // Whether a change written now could be undone.
      canUndo: async () => (await saving.changes()).canUndo === true,
      // What the last save holds, or null: what Undo goes back to.
      savedData: async () => (await saving.changes()).saved ?? null,
      // A dated copy of what is stored now. It changes nothing about saving.
      saveCopy: () => saving.saveCopy(),
      // The floating button on the Budget screen.
      addLine: () => (current?.addLine ? current : budgetScreen(mine)).addLine(),
      // The paycheck window: an ID to change one, nothing for a new one.
      openPaycheck: id => paycheckDialog(mine, { id }),
      // The month the budget screen is asked to show.
      budgetAsked: null,
      calculators: openCalculatorState({ store, fileId: data.fileId }),
      // What the last "Import bank file" button asked for, until the screen takes it.
      importAsked: null,
      startImport(accountId, carried) {
        mine.importAsked = { accountId, carried };
        env.location.hash = '#import';
        mine.refresh();
      },
      gateway,
      // A file made on this device and handed to the browser. It is no save: nothing about saving changes.
      download: save,
      print: () => printer.print(),
      // What the screen on show prints as, if it has its own.
      printView: () => current?.printView?.(),
      // The entry's register, with that entry open for editing.
      openEntry(accountId, entryId) {
        env.location.hash = `#a/${accountId}`;
        mine.refresh();
        return current?.edit?.(entryId);
      },
    };

    year = mine.today().slice(0, 4);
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
    // The way back to the setup guide from the import and the registers it sends the user to.
    const guideBar = el('div', { class: 'setup-bar', hidden: true },
      el('a', { href: '#setup', class: 'button small primary' }, '‹ Back to budget setup'),
      button('Close the guide', () => {
        mine.setup.set({ ...mine.setup.get(), active: false });
        guideBar.hidden = true;
      }, { class: 'button small' }));
    // What is typed and would not outlast a reload, said as what to do about it, or ''.
    mine.unkept = () => {
      if (!mine.entry.keepTyped() || !mine.failed.kept()) {
        return 'This browser cannot keep what you have typed over a reload. Add it, clear it or discard it first.';
      }
      for (const [id, screen] of held) {
        if (screen.pending()) {
          if (id === '#import') return 'Import or cancel the bank file first.';
          if (id === '#setup') return 'Write or clear your choices in the budget setup first.';
          if (id === '#match') return 'Mark or clear your choices of transfers first.';
          if (id === '#budget') return 'Write or clear next year’s amounts in the year review first.';
          if (id.startsWith('#r/')) return 'Clear the statement date and balance you typed to reconcile first.';
          const name = data.accounts.find(a => a.id === id)?.name ?? 'an account';
          return `Update or cancel the entry you are editing in ${name} first.`;
        }
      }
      return '';
    };

    mine.refresh = () => {
      // Left behind by another tab's change: its parts must not draw over what replaced it.
      if (app !== mine) return;
      const id = screenKey();
      if (id && !held.has(id)) {
        held.set(id, id === '#categories' ? categoriesScreen(mine) : id === '#payees' ? payeesScreen(mine) : id === '#paychecks' ? paychecksScreen(mine) : id === '#budget' ? budgetScreen(mine) : id === '#history' ? historyScreen(mine)
          : id === '#recurring' ? recurringScreen(mine)
          : id === '#import' ? importScreen(mine) : id === '#setup' ? setupScreen(mine)
          : id === '#match' ? matchingScreen(mine)
          : id.startsWith('#r/') ? reconcileScreen(mine, id.slice(3)) : registerScreen(mine, id));
      }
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
        place.replaceChildren(guideBar, screen?.node ?? el('p', { class: 'note pick' }, 'Choose an account.'));
      } else if (!screen && !place.firstChild) {
        place.replaceChildren(guideBar, el('p', { class: 'note pick' }, 'Choose an account.'));
      }
      main.classList.toggle('has-register', Boolean(screen));
      guideBar.hidden = !((id === '#import' || (id && !id.startsWith('#'))) && mine.setup.get()?.active);
      accounts.refresh();
      failed.refresh();
      mine.entry.refresh();
      // Last, when the page has its full height. On the first draw the browser's own restoring is left alone.
      if (changed && screen && drawn) env.scrollTo?.(0, scrolled.get(id) ?? 0);
      if (changed) screen?.shown?.();
      drawn = true;
    };
    env.onscroll = () => {
      if (current && screenKey() === currentId) scrolled.set(currentId, env.scrollY);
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
    function layoutChanged() {
      if (env.location.hash === '') mine.refresh();
    }
    wide?.addEventListener?.('change', layoutChanged);
    env.onhashchange = () => {
      held.get('#setup')?.left?.();
      mine.refresh();
    };

    const repairs = (loaded.warnings ?? []).filter(w => !notRecordedThen(w)).map(w => (w.type === 'missingCollection'
      ? `The stored data was missing its list of ${w.collection}; it reads as empty.` : w.message ?? w.type));
    const { buttons, bar } = ui.controls(calculatorsButton(mine));
    root.replaceChildren(head(buttons), update, bar, keeping.node, marks, ui.said, failed.node, mine.entry.button, main);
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
    printer.clear();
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
