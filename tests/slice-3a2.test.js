// Register follow-ups: name rules, closing with a balance, typing during a write, and the screen paths that the
// Slice 2 review fixed. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import * as V from '../app/js/view.js';
import * as F from '../app/js/forms.js';
import { openDrafts, openFailed, openLastAccount, openLastImport } from '../app/js/drafts.js';
import { failedPane } from '../app/js/ui/failed.js';
import { openFilters } from '../app/js/filters.js';
import { createGateway } from '../app/js/ui/gateway.js';
import { newEntry } from '../app/js/ui/newentry.js';
import { registerScreen } from '../app/js/ui/register.js';
import { closeDialog } from '../app/js/ui/accounts.js';
import { warningLines } from '../app/js/ui/records.js';
import { buttonNamed, click, document, install, press, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

// A store that counts its writes, and can be told to fail or to hold them.
async function basics() {
  const inner = memoryBackend();
  const control = { writes: 0, fail: false };
  const backend = {
    ...inner,
    async transact(keys, work) {
      return inner.transact(keys, read => {
        const done = work(read);
        if (done.writes) {
          if (control.fail) throw new Error('disk full');
          control.writes += 1;
        }
        return done;
      });
    },
  };
  const store = openStore({ manifest: S.manifest, backend, now });
  assert.ok((await store.create(S.createRegister({ fileId: 'file-1' }))).ok);
  const ok = async (command, input) => {
    const result = await R.run(store, command, input, now());
    assert.ok(result.ok, `${command.name}: ${result.code} ${result.message}`);
    return result;
  };
  const load = async () => (await store.load()).data;
  const text = async () => (await store.exportText()).text;
  const account = async over => (await ok(R.addAccount, {
    type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01', ...over,
  })).id;
  const checking = await account({ name: 'Example Checking' });
  const savings = await account({ name: 'Example Savings', type: 'savings', openingBalanceCents: 0 });
  const category = async over => (await ok(R.addCategory, over)).id;
  const food = await category({ name: 'Food' });
  const groceries = await category({ name: 'Groceries', parentId: food });
  const home = await category({ name: 'Home' });
  return { store, control, ok, load, text, account, category, checking, savings, food, groceries, home };
}

// The screens' surroundings, as main.js builds them.
async function screen(s) {
  install();
  let data = await s.load();
  const memory = new Map();
  const storage = {
    getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k),
  };
  const app = {
    data: () => data,
    accountId: () => s.checking,
    drafts: openDrafts({ folder: '/t/', storage }),
    failed: openFailed({ folder: '/t/', storage }),
    lastAccount: openLastAccount({ folder: '/t/', storage }),
    storage,
    filters: openFilters({ folder: '/t/', storage }),
    refresh: () => {},
    reload: async () => { data = await s.load(); app.refresh(); },
  };
  app.gateway = createGateway({
    store: s.store, onData: next => { data = next; app.refresh(); }, onReadOnly: () => {}, onWarnings: () => {},
  });
  return app;
}

// The list of entries not added above the accounts' registers, and one register at a time under it.
async function register(s) {
  const app = await screen(s);
  let shown = s.checking;
  const held = new Map();
  const place = document.createElement('div');
  app.accountId = () => shown;
  const pane = failedPane(app);
  app.entry = newEntry(app);
  app.added = id => held.get(shown).noteAdded(id);
  app.refresh = () => {
    if (!held.has(shown)) held.set(shown, registerScreen(app, shown));
    held.get(shown).refresh();
    if (place.firstChild !== held.get(shown).node) place.replaceChildren(held.get(shown).node);
    pane.refresh();
    app.entry.refresh();
  };
  app.show = id => {
    shown = id;
    app.refresh();
  };
  document.body.append(pane.node, place, app.entry.button);
  app.refresh();
  const node = held.get(s.checking).node;
  click(app.entry.button);
  const dialog = document.querySelector('dialog[open]');
  const quick = dialog.querySelector('form.quick');
  const box = name => quick.querySelector(`[name=${name}]`);
  const entries = async () => (await s.load()).entries.filter(e => !e.deletedAt);
  // The page behind the window can be pressed only once it is closed.
  const close = async () => {
    click(buttonNamed(dialog, 'Close'));
    await settle(() => !dialog.hasAttribute('open'));
  };
  return { app, node, dialog, quick, box, close, entries, pane: pane.node };
}
const idle = app => settle(() => !app.gateway.busy());
const dialogNamed = title => document.querySelectorAll('dialog[open]')
  .find(d => d.querySelector('h2').textContent === title) ?? null;

// ---------------------------------------------------------------- 1. names

test('an account name already used is refused, whatever its case, outer spaces or status', async () => {
  const s = await basics();
  await s.ok(R.closeAccount, { id: s.savings, closedDate: '2026-02-01' });
  const before = await s.text();
  for (const name of ['Example Checking', '  example CHECKING ', 'EXAMPLE SAVINGS']) {
    const result = await R.run(s.store, R.addAccount,
      { name, type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' }, now());
    assert.equal(result.code, 'duplicate-name', name);
  }
  const renamed = await R.run(s.store, R.editAccount, { id: s.savings, name: 'example checking' }, now());
  assert.equal(renamed.code, 'duplicate-name');
  assert.equal(await s.text(), before);
  // Its own name, in another case, is not "another" account.
  await s.ok(R.editAccount, { id: s.checking, name: 'EXAMPLE Checking' });
});

test('a category name is refused under the same parent only', async () => {
  const s = await basics();
  for (const input of [{ name: ' food ' }, { name: 'GROCERIES', parentId: s.food }]) {
    assert.equal((await R.run(s.store, R.addCategory, input, now())).code, 'duplicate-name');
  }
  await s.ok(R.addCategory, { name: 'Groceries' });
  await s.ok(R.addCategory, { name: 'Groceries', parentId: s.home });
});

test('two of a name after a merge are warned of, and can still be edited otherwise', async () => {
  const s = await basics();
  const data = await s.load();
  data.accounts.push(S.makeAccount(
    { name: ' example checking', type: 'cash', openingBalanceCents: 0, openingDate: '2026-01-01' }, now(), 'twin'));
  data.categories.push(S.makeCategory({ name: 'groceries', parentId: s.food }, now(), 'twin-c'));
  const found = V.warnings(data);
  assert.deepEqual(found.duplicateNames.map(d => [d.collection, [...d.ids].sort()]), [
    ['accounts', [s.checking, 'twin'].sort()], ['categories', [s.groceries, 'twin-c'].sort()],
  ]);
  const all = warningLines(data, found).join('\n');
  assert.match(all, /2 accounts are called "Example Checking"/i);
  assert.match(all, /2 categories are called "Food: Groceries"/i);
  assert.match(warningLines(data, found, 'twin').join('\n'), /2 accounts/);
  assert.doesNotMatch(warningLines(data, found, s.savings).join('\n'), /are called/);
  const edited = R.editAccount(data, { id: 'twin', targetCents: 100 }, now());
  assert.equal(edited.ok, true);
});

// ---------------------------------------------------------------- 2. closing with a balance

const CASES = [
  ['checking', 5000], ['checking', -5000], ['savings', 5000], ['savings', -5000], ['cash', 5000], ['cash', -5000],
  ['credit', -5000], ['credit', 5000], ['loan', -5000], ['loan', 5000],
];

test('closing by transfer or adjustment brings every type to zero, in one write', async () => {
  for (const [kind, balance] of CASES) {
    for (const settleBy of ['transfer', 'adjust']) {
      const s = await basics();
      const id = await s.account({ name: 'Closing', type: kind, openingBalanceCents: balance });
      const writes = s.control.writes;
      const result = await s.ok(R.closeAccount, {
        id, closedDate: '2026-03-01', closedReason: 'moved', settle: settleBy, balanceCents: balance,
        ...(settleBy === 'transfer' && { otherAccountId: s.checking }),
      });
      const label = `${kind} ${balance} ${settleBy}`;
      assert.equal(s.control.writes, writes + 1, label);
      const data = await s.load();
      const sums = V.balances(data);
      assert.equal(sums.get(id), 0, label);
      assert.equal(data.accounts.find(a => a.id === id).status, 'closed', label);
      assert.equal(data.entries.length, 1, label);
      const [made] = data.entries;
      assert.equal(made.id, result.movedId, label);
      assert.equal(made.date, '2026-03-01', label);
      if (settleBy === 'transfer') {
        // What was in the account is now in the other one; what was owed was paid from it.
        assert.equal(sums.get(s.checking), 100000 + balance, label);
        assert.deepEqual([made.fromAccountId, made.toAccountId, made.amountCents, made.chargeCents ?? 0],
          balance > 0 ? [id, s.checking, 5000, 0] : [s.checking, id, 5000, 0], label);
      } else {
        assert.equal(made.amountCents, 0 - balance, label);
        assert.equal(sums.get(s.checking), 100000, label);
      }
    }
  }
});

test('a closing that is refused or fails writes nothing', async () => {
  const s = await basics();
  const id = await s.account({ name: 'Closing', openingBalanceCents: 5000 });
  const gone = await s.account({ name: 'Gone', openingBalanceCents: 0 });
  await s.ok(R.closeAccount, { id: gone, closedDate: '2026-02-01' });
  const before = await s.text();
  const request = { id, closedDate: '2026-03-01', settle: 'transfer', otherAccountId: s.checking, balanceCents: 5000 };
  const refused = [
    [{ balanceCents: 4000 }, 'balance-changed'],
    [{ balanceCents: undefined }, 'balance-changed'],
    [{ otherAccountId: id }, 'bad-account'],
    [{ otherAccountId: gone }, 'bad-account'],
    [{ otherAccountId: 'nothing' }, 'bad-account'],
    [{ settle: 'burn' }, 'invalid'],
    [{ closedDate: 'soon' }, 'invalid'],
  ];
  for (const [over, code] of refused) {
    const result = await R.run(s.store, R.closeAccount, { ...request, ...over }, now());
    assert.equal(result.code, code, JSON.stringify(over));
  }
  assert.equal(await s.text(), before);
  s.control.fail = true;
  await assert.rejects(R.run(s.store, R.closeAccount, request, now()), /disk full/);
  s.control.fail = false;
  assert.equal(await s.text(), before);
});

test('the closing window: cancel writes nothing; a choice writes once', async () => {
  const s = await basics();
  const app = await screen(s);
  const writes = s.control.writes;
  const open = async () => {
    closeDialog(app, { id: s.checking, name: 'Example Checking', type: 'checking' });
    await settle(() => dialogNamed('Close Example Checking?'));
    click(buttonNamed(dialogNamed('Close Example Checking?'), 'Close account'));
    await settle(() => dialogNamed('The account still has a balance'));
    return dialogNamed('The account still has a balance');
  };
  let box = await open();
  click(buttonNamed(box, 'Cancel'));
  await idle(app);
  click(buttonNamed(dialogNamed('Close Example Checking?'), 'Cancel'));
  await idle(app);
  assert.equal(s.control.writes, writes);

  box = await open();
  // Nothing is chosen for the user.
  click(buttonNamed(box, 'Close account'));
  await idle(app);
  assert.match(box.querySelector('.problem').textContent, /Choose/);
  assert.equal(s.control.writes, writes);
  const radio = box.querySelectorAll('[name=how]').find(r => r.getAttribute('value') === 'transfer');
  radio.checked = true;
  radio.fire('change');
  box.querySelector('[name=otherAccountId]').value = s.savings;
  click(buttonNamed(box, 'Close account'));
  await settle(() => !document.querySelector('dialog[open]'));
  assert.equal(s.control.writes, writes + 1);
  assert.equal(V.balances(await s.load()).get(s.savings), 100000);
});

test('the closing window asks again if a balance that was zero no longer is', async () => {
  const s = await basics();
  const app = await screen(s);
  closeDialog(app, { id: s.checking, name: 'Example Checking', type: 'checking' });
  await settle(() => dialogNamed('Close Example Checking?'));
  click(buttonNamed(dialogNamed('Close Example Checking?'), 'Close account'));
  await settle(() => dialogNamed('The account still has a balance'));
  const box = dialogNamed('The account still has a balance');
  const radio = box.querySelectorAll('[name=how]').find(r => r.getAttribute('value') === 'adjust');
  radio.checked = true;
  radio.fire('change');
  const spend = amountCents => s.ok(R.addEntry, { accountId: s.checking, date: '2026-02-01', amountCents });
  await spend(-100000);
  click(buttonNamed(box, 'Close account'));
  await idle(app);
  assert.match(box.textContent, /\$0\.00/);
  await spend(-500);
  click(buttonNamed(box, 'Close account'));
  await idle(app);
  assert.match(box.textContent, /-\$5\.00/);
  click(buttonNamed(box, 'Close account'));
  await settle(() => !document.querySelector('dialog[open]'));
  assert.equal(V.balances(await s.load()).get(s.checking), 0);
});

// ---------------------------------------------------------------- 4. keys during a write

test('the form is ready for the next entry as soon as Enter is pressed', async () => {
  const s = await basics();
  const r = await register(s);
  type(r.box('payee'), 'First');
  type(r.box('outflow'), '3');
  press('Enter');
  // Before anything is written: keys that follow have a live, empty row to go to.
  assert.equal(document.activeElement, r.box('date'));
  assert.equal(r.box('payee').value, '');
  assert.equal(r.box('outflow').value, '');
  type(r.box('payee'), 'Second');
  await new Promise(resolve => setImmediate(resolve));
  // The rest of the page takes no input meanwhile.
  assert.equal(r.node.querySelector('.register-head').inertNow, true);
  await idle(r.app);
  assert.equal(r.box('payee').value, 'Second');
  assert.equal(document.activeElement, r.box('payee'));
  assert.equal(r.node.querySelector('.register-head').inertNow, false);
  assert.equal(r.app.drafts.get('new').payee, 'Second');
  assert.deepEqual((await r.entries()).map(e => e.payee), ['First']);
});

test('an entry finished during a write is added after it; a blank Enter is ignored', async () => {
  const s = await basics();
  const r = await register(s);
  type(r.box('payee'), 'First');
  type(r.box('outflow'), '3');
  press('Enter');
  press('Enter');
  press('Enter');
  assert.equal(r.quick.querySelector('.problem').textContent, '');
  assert.equal(document.activeElement, r.box('date'));
  type(r.box('payee'), 'Second');
  type(r.box('outflow'), '4');
  press('Enter');
  assert.equal(r.box('payee').value, '');
  await idle(r.app);
  assert.deepEqual((await r.entries()).map(e => [e.payee, e.amountCents]), [['First', -300], ['Second', -400]]);
  assert.equal(r.app.drafts.get('new'), null);
});

async function failOne(s, r, payee = 'First') {
  s.control.fail = true;
  type(r.box('payee'), payee);
  type(r.box('outflow'), '3');
  press('Enter');
  await idle(r.app);
  s.control.fail = false;
}

test('an entry that was not added is listed, and can be put back without overwriting what was typed since', async () => {
  const s = await basics();
  const r = await register(s);
  s.control.fail = true;
  type(r.box('payee'), 'First');
  type(r.box('outflow'), '3');
  press('Enter');
  type(r.box('payee'), 'Second');
  await idle(r.app);
  s.control.fail = false;
  assert.equal(r.box('payee').value, 'Second');
  assert.match(r.pane.textContent, /Example Checking.*First.*not kept/);
  await r.close();
  click(buttonNamed(r.pane, 'Put it back'));
  await settle(() => r.box('payee').value === 'First');
  assert.equal(r.box('outflow').value, '3');
  assert.match(r.pane.textContent, /Second/);
  press('Enter');
  await idle(r.app);
  await r.close();
  click(buttonNamed(r.pane, 'Put it back'));
  await settle(() => r.box('payee').value === 'Second');
  assert.equal(r.pane.textContent, '');
  assert.deepEqual((await r.entries()).map(e => e.payee), ['First']);
});

test('a failed entry survives closing the account, here or elsewhere, and a reload', async () => {
  for (const where of ['here', 'elsewhere']) {
    const s = await basics();
    const r = await register(s);
    await failOne(s, r);
    await r.close();
    const request = { id: s.checking, closedDate: '2026-03-01', override: true, balanceCents: 100000 };
    if (where === 'here') {
      assert.ok((await r.app.gateway.write(R.closeAccount, request)).ok);
    } else {
      await s.ok(R.closeAccount, request);
      await r.app.reload();
    }
    assert.match(r.pane.textContent, /First/, where);
    click(buttonNamed(r.pane, 'Put it back'));
    await settle(() => /reopen/i.test(r.pane.textContent));
    assert.match(r.pane.textContent, /First.*closed.*[Rr]eopen it/, where);
    // A reload: what the tab's storage holds is all that is left.
    const again = openFailed({ folder: '/t/', storage: r.app.storage });
    assert.deepEqual(again.list().map(i => [i.accountId, i.form.payee, i.form.outflow]), [[s.checking, 'First', '3']]);
    await s.ok(R.reopenAccount, { id: s.checking });
    await r.app.reload();
    click(buttonNamed(r.pane, 'Put it back'));
    await settle(() => !r.app.failed.list().length);
    assert.equal(r.box('payee').value, 'First', where);
    assert.equal(r.box('accountId').value, s.checking, where);
  }
});

test('a failure shows on whatever account is on screen, and discarding asks first', async () => {
  const s = await basics();
  const r = await register(s);
  s.control.fail = true;
  type(r.box('payee'), 'Gone back');
  type(r.box('outflow'), '9');
  press('Enter');
  await r.close();
  r.app.show(s.savings);
  await idle(r.app);
  assert.equal(r.dialog.hasAttribute('open'), false);
  assert.match(r.pane.textContent, /Example Checking.*Gone back.*not kept/);
  click(buttonNamed(r.pane, 'Discard'));
  await settle(() => dialogNamed('Discard this entry?'));
  click(buttonNamed(dialogNamed('Discard this entry?'), 'Cancel'));
  await settle(() => !document.querySelector('dialog[open]'));
  assert.equal(r.app.failed.list().length, 1);
  click(buttonNamed(r.pane, 'Discard'));
  await settle(() => dialogNamed('Discard this entry?'));
  click(buttonNamed(dialogNamed('Discard this entry?'), 'Discard'));
  await settle(() => !r.app.failed.list().length);
  assert.equal(r.pane.textContent, '');
});

test('a late Enter or space does not press a button the write left in focus', async () => {
  const s = await basics();
  const r = await register(s);
  const early = performance.now();
  await r.app.gateway.write(R.addCategory, { name: 'Later' });
  const button = buttonNamed(r.node, 'Edit account');
  button.focus();
  assert.equal(button.fire('keydown', { key: 'Enter', timeStamp: early }).defaultPrevented, true);
  assert.equal(button.fire('keydown', { key: ' ', timeStamp: early }).defaultPrevented, true);
  assert.equal(button.fire('keydown', { key: 'Enter' }).defaultPrevented, false);
});

test('a late Enter on a button of the quick-add still counts', async () => {
  const s = await basics();
  const r = await register(s);
  const early = performance.now();
  await r.app.gateway.write(R.addCategory, { name: 'Later' });
  const add = buttonNamed(r.quick, 'Add entry');
  add.focus();
  assert.equal(add.fire('keydown', { key: 'Enter', timeStamp: early }).defaultPrevented, false);
});

test('a second press of "Add entry" on the emptied row says nothing and goes back to the date', async () => {
  const s = await basics();
  const r = await register(s);
  const add = buttonNamed(r.quick, 'Add entry');
  type(r.box('payee'), 'First');
  type(r.box('outflow'), '3');
  click(add);
  click(add);
  assert.equal(r.quick.querySelector('.problem').textContent, '');
  assert.equal(document.activeElement, r.box('date'));
  const early = performance.now();
  await idle(r.app);
  // The same, delivered only after the write has finished.
  add.focus();
  add.fire('click', { timeStamp: early });
  r.quick.fire('submit');
  assert.equal(r.quick.querySelector('.problem').textContent, '');
  assert.equal(document.activeElement, r.box('date'));
  assert.equal((await r.entries()).length, 1);
  // Meant, with nothing running, it is answered as before.
  click(add);
  assert.match(r.quick.querySelector('.problem').textContent, /amount/);
});

// ---------------------------------------------------------------- 5. what the Slice 2 review fixed

test('splits that autofill put there, then edited, are what is stored', async () => {
  const s = await basics();
  await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-01-05', payee: 'Example Store', amountCents: -1000,
    splits: [{ categoryId: s.groceries, amountCents: -700 }, { categoryId: s.home, amountCents: -300 }],
  });
  const r = await register(s);
  type(r.box('payee'), 'Example Store');
  type(r.box('outflow'), '10');
  r.box('outflow').fire('change');
  // A second look, as when the payee box is left: it finds the same splits.
  r.box('payee').focus();
  r.box('memo').focus();
  const amounts = r.quick.querySelectorAll('[name=split-amount]');
  assert.equal(amounts.length, 2);
  type(amounts[0], '6');
  type(amounts[1], '4');
  r.box('memo').focus();
  press('Enter');
  await idle(r.app);
  const added = (await r.entries()).at(-1);
  assert.deepEqual(added.splits.map(p => p.amountCents), [-600, -400]);
});

test('delete asks again when the entry changed while the question was open', async () => {
  const s = await basics();
  const id = (await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-01-05', payee: 'Old Name', amountCents: -1000,
  })).id;
  const r = await register(s);
  await r.close();
  click(r.node.querySelector(`[data-id="${id}"] .danger`));
  await settle(() => dialogNamed('Delete this entry?'));
  const first = dialogNamed('Delete this entry?');
  assert.match(first.textContent, /Old Name.*10\.00/);
  await s.ok(R.editEntry, { id, payee: 'New Name' });
  click(buttonNamed(first, 'Delete'));
  await settle(() => dialogNamed('Delete this entry?') && dialogNamed('Delete this entry?') !== first);
  assert.equal((await r.entries()).length, 1);
  assert.match(dialogNamed('Delete this entry?').textContent, /New Name/);
  click(buttonNamed(dialogNamed('Delete this entry?'), 'Delete'));
  await settle(() => !document.querySelector('dialog[open]'));
  assert.equal((await r.entries()).length, 0);
});

test('conversion asks again, with the record as it now is, when it changed while the question was open', async () => {
  const s = await basics();
  const id = (await s.ok(R.addEntry, {
    accountId: s.checking, date: '2026-01-05', payee: 'Example Move', amountCents: -1000,
  })).id;
  const r = await register(s);
  await r.close();
  click(r.node.querySelector(`[data-id="${id}"] [data-action=edit]`));
  await settle(() => r.node.querySelector('form.editing'));
  click(buttonNamed(r.node.querySelector('form.editing'), 'Make it a transfer…'));
  await settle(() => dialogNamed('Make it a transfer'));
  dialogNamed('Make it a transfer').querySelector('[name=otherAccountId]').value = s.savings;
  click(buttonNamed(dialogNamed('Make it a transfer'), 'Continue'));
  await settle(() => dialogNamed('Make it a transfer?'));
  const first = dialogNamed('Make it a transfer?');
  assert.match(first.textContent, /10\.00/);
  await s.ok(R.editEntry, { id, amountCents: -2500, categoryId: '' });
  click(buttonNamed(first, 'Make it a transfer'));
  await settle(() => dialogNamed('Make it a transfer?') && dialogNamed('Make it a transfer?') !== first);
  assert.equal((await r.entries())[0].type, 'entry');
  assert.match(dialogNamed('Make it a transfer?').textContent, /25\.00/);
  click(buttonNamed(dialogNamed('Make it a transfer?'), 'Make it a transfer'));
  await settle(() => !document.querySelector('dialog[open]'));
  assert.deepEqual((await r.entries()).map(e => [e.type, e.amountCents]), [['transfer', 2500]]);
});

test('a refused promise to keep the data is said, and can be dismissed', async () => {
  const { keepingNotice } = await import('../app/js/ui/keeping.js');
  const shown = async storage => {
    install();
    const { node } = keepingNotice(storage, {
      getDevice: async () => null, setDevice: async () => {},
    }, 'example');
    document.body.append(node);
    await settle();
    return node;
  };
  for (const storage of [
    { persisted: async () => true }, { persisted: async () => false, persist: async () => true },
  ]) assert.equal((await shown(storage)).hasAttribute('hidden'), true);
  for (const storage of [undefined, { persisted: async () => false, persist: async () => false }]) {
    const node = await shown(storage);
    assert.equal(node.hasAttribute('hidden'), false);
    assert.match(node.textContent, /may discard/);
    click(buttonNamed(node, 'Dismiss'));
    assert.equal(node.hasAttribute('hidden'), true);
  }
});

test('last import removes old keys and refuses late writes after retirement', () => {
  const memory = new Map([['register:last-import:example', 'a'], ['register:last-import:sample', 'b'], ['other', 'c']]);
  const storage = {
    get length() { return memory.size; },
    key: i => [...memory.keys()][i],
    removeItem: key => memory.delete(key),
    getItem: key => memory.get(key),
    setItem: (key, value) => memory.set(key, value),
  };
  const last = openLastImport({ folder: '/t/', storage });
  assert.deepEqual([...memory], [['other', 'c']]);
  last.set(' Example ', 'a');
  assert.equal(last.get('example'), 'a');
  assert.equal(openLastImport({ folder: '/other/', storage }).get('example'), '');
  last.retire();
  memory.clear();
  last.set('example', 'b');
  assert.equal(memory.size, 0);
  assert.equal(openLastImport({ folder: '/t/', storage: {} }).get('example'), '');
});

test('Dismiss survives reload, save and another edit for this register only', async () => {
  install();
  const { keepingNotice } = await import('../app/js/ui/keeping.js');
  const backend = memoryBackend();
  const open = () => openStore({ manifest: S.manifest, backend, now });
  const store = open();
  const fileId = 'example';
  await store.create(S.createRegister({ fileId }));
  const before = await store.exportText();
  const first = keepingNotice(undefined, store, fileId);
  await first.ready;
  click(buttonNamed(first.node, 'Dismiss'));
  assert.deepEqual(await store.exportText(), before);
  const { setLastSynced } = await import('../app/js/target.js');
  assert.ok((await setLastSynced(store, 'example-file', before.text)).ok);
  assert.ok((await R.run(store, R.addCategory, { name: 'Example Food' }, now())).ok);
  const next = keepingNotice(undefined, open(), fileId);
  await next.ready;
  assert.ok(next.node.hasAttribute('hidden'));
  const cleanStore = openStore({ manifest: S.manifest, backend: memoryBackend(), now });
  await cleanStore.create(S.createRegister({ fileId: 'clean' }));
  const clean = keepingNotice(undefined, cleanStore, 'clean');
  await clean.ready;
  click(buttonNamed(clean.node, 'Dismiss'));
  const reopened = keepingNotice(undefined, cleanStore, 'clean');
  await reopened.ready;
  assert.ok(reopened.node.hasAttribute('hidden'));
  await store.setDevice('keeping:' + fileId, { period: null }, { fileId });
  const legacy = keepingNotice(undefined, open(), fileId);
  await legacy.ready;
  assert.ok(legacy.node.hasAttribute('hidden'));
  const other = keepingNotice(undefined, store, 'another');
  await other.ready;
  assert.equal(other.node.hasAttribute('hidden'), false);
});
