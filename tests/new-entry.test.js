// The "New entry" window: where it opens from, which account it takes, and what it keeps. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import * as R from '../app/js/register.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, press, settle, type } from './dom-stub.js';

let clock = Date.UTC(2026, 0, 1);
const now = () => new Date(clock += 1000);

const memoryStorage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
};

async function basics() {
  const inner = memoryBackend();
  const control = { fail: false };
  const backend = {
    ...inner,
    async transact(keys, work) {
      return inner.transact(keys, read => {
        const done = work(read);
        if (done.writes && (control.fail || control.failOnce)) {
          control.failOnce = false;
          throw new Error('disk full');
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
  const account = async name => (await ok(R.addAccount,
    { name, type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' })).id;
  const checking = await account('Example Checking');
  const savings = await account('Example Savings');
  const old = await account('Example Old');
  await ok(R.closeAccount, { id: old, closedDate: '2026-02-01', override: true, balanceCents: 100000 });
  const entries = async () => (await load()).entries.filter(e => !e.deletedAt);
  return { store, control, ok, load, checking, savings, old, entries };
}

const dialogNamed = title => document.querySelectorAll('dialog[open]')
  .find(d => d.querySelector('h2').textContent === title) ?? null;

// The whole app. `kept` is what a reload of the tab finds again.
async function page(s, hash = '', kept = { local: memoryStorage(), session: memoryStorage() }) {
  install();
  globalThis.location = { hash, pathname: '/t/', search: '' };
  globalThis.localStorage = kept.local;
  globalThis.sessionStorage = kept.session;
  const root = document.createElement('div');
  document.body.append(root);
  let heard = () => {};
  const env = {
    BroadcastChannel: class {
      addEventListener(type, run) { heard = run; }
      postMessage() {}
    },
    location: globalThis.location, history: { replaceState() {} }, scrollY: 0, asked: [],
    scrollTo(x, y) { env.asked.push(y); env.scrollY = y; },
  };
  await startApp({ root, store: s.store, env, folder: '/t/', save: () => {} }).started;
  await settle();
  const go = async to => {
    env.location.hash = to;
    env.onhashchange();
    await settle();
  };
  const opener = () => root.querySelector('.new-entry');
  const box = () => dialogNamed('New entry');
  const open = async () => {
    click(opener());
    await settle(() => box());
    return box();
  };
  const field = name => box().querySelector(`[name=${name}]`);
  const close = async () => {
    click(buttonNamed(box(), 'Close'));
    await settle(() => !box());
  };
  const idle = () => settle(() => !document.body.querySelectorAll('.busy').length);
  const fill = (payee, outflow) => {
    type(field('payee'), payee);
    type(field('outflow'), outflow);
  };
  const add = async () => {
    click(buttonNamed(box(), 'Add entry'));
    await settle();
    await idle();
  };
  const choose = id => {
    field('accountId').value = id;
    field('accountId').fire('change');
  };
  return { root, env, hear: () => heard(), go, opener, box, open, field, close, idle, fill, add, choose, kept };
}

test('no register has a form at the top; every screen has the button', async () => {
  const s = await basics();
  const p = await page(s);
  for (const hash of ['', `#a/${s.checking}`, `#a/${s.old}`]) {
    await p.go(hash);
    assert.equal(p.root.querySelectorAll('form.quick').length, 0, hash);
    assert.equal(p.root.querySelectorAll('.new-entry').length, 1, hash);
  }
  await p.open();
  const options = p.field('accountId').querySelectorAll('option').map(o => o.textContent);
  assert.deepEqual(options, ['Choose…', 'Example Checking', 'Example Savings']);
});

test('the account is the one on screen; with none, saving is refused by the field', async () => {
  const s = await basics();
  const p = await page(s);
  await p.open();
  assert.equal(p.field('accountId').value, '');
  assert.equal(document.activeElement, p.field('accountId'));
  p.fill('Nowhere', '3');
  await p.add();
  assert.match(p.box().querySelector('.field.account').textContent, /Choose the account/);
  assert.equal(p.field('accountId').getAttribute('aria-invalid'), 'true');
  assert.equal((await s.entries()).length, 0);
  assert.equal(p.field('payee').value, 'Nowhere');
  p.choose(s.savings);
  await p.add();
  assert.deepEqual((await s.entries()).map(e => [e.accountId, e.payee]), [[s.savings, 'Nowhere']]);
  await p.close();
  await p.go(`#a/${s.checking}`);
  await p.open();
  assert.equal(p.field('accountId').value, s.checking);
  assert.equal(document.activeElement, p.field('date'));
});

test('with no account on screen it is the one last added to, over a reload, while it is open', async () => {
  const s = await basics();
  let p = await page(s, `#a/${s.savings}`);
  await p.open();
  p.fill('One', '3');
  await p.add();
  p = await page(s, '', { local: p.kept.local, session: memoryStorage() });
  await p.open();
  assert.equal(p.field('accountId').value, s.savings);
  await p.close();
  // A closed account on screen counts as none.
  await p.go(`#a/${s.old}`);
  await p.open();
  assert.equal(p.field('accountId').value, s.savings);
  await p.close();
  await s.ok(R.closeAccount, { id: s.savings, closedDate: '2026-02-01', override: true, balanceCents: 99700 });
  p = await page(s, '', { local: p.kept.local, session: memoryStorage() });
  await p.open();
  assert.equal(p.field('accountId').value, '');
});

test('after adding it stays open and empty, says what was added, and the register behind is as it was', async () => {
  const s = await basics();
  const made = await s.store.change(data => {
    let next = data;
    for (let i = 0; i < 260; i += 1) {
      next = R.addEntry(next,
        { accountId: s.checking, date: '2026-02-01', payee: `Invented ${i}`, amountCents: -100 }, now()).data;
    }
    return next;
  });
  assert.ok(made.ok);
  const p = await page(s, `#a/${s.checking}`);
  type(p.root.querySelector('[name=search]'), 'Invented');
  click(buttonNamed(p.root, 'Show more'));
  p.env.scrollY = 4000;
  p.env.onscroll();
  p.opener().focus();
  await p.open();
  p.fill('Invented new', '3');
  await p.add();
  assert.ok(p.box());
  assert.equal(p.field('payee').value, '');
  assert.equal(p.field('outflow').value, '');
  assert.equal(p.field('accountId').value, s.checking);
  assert.match(p.box().querySelector('.notice').textContent, /Added.*Invented new.*Example Checking/);
  assert.equal(p.root.querySelectorAll('.rows [data-id]').length, 261);
  p.fill('Kept out', '4');
  await p.add();
  assert.match(p.box().querySelector('.notice').textContent, /Kept out.*hidden by the filters/);
  assert.match(p.root.textContent, /just added is hidden by the filters/);
  await p.close();
  assert.equal(document.activeElement, p.opener());
  assert.equal(p.root.querySelector('[name=search]').value, 'Invented');
  assert.equal(p.root.querySelectorAll('.rows [data-id]').length, 261);
  assert.deepEqual(p.env.asked, []);
});

test('closing loses nothing typed, and changing the account keeps it', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  await p.open();
  p.fill('Half', '3');
  type(p.field('memo'), 'm');
  p.choose(s.savings);
  assert.deepEqual(['payee', 'outflow', 'memo'].map(n => p.field(n).value), ['Half', '3', 'm']);
  await p.close();
  await p.open();
  assert.deepEqual(['accountId', 'payee', 'outflow'].map(n => p.field(n).value), [s.savings, 'Half', '3']);
  const again = await page(s, `#a/${s.checking}`, p.kept);
  await again.open();
  assert.deepEqual(['accountId', 'payee', 'memo'].map(n => again.field(n).value), [s.savings, 'Half', 'm']);
});

test('closed and reopened during a write: one entry, the new typing kept, and the focus comes back', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  await p.open();
  p.fill('First', '3');
  click(buttonNamed(p.box(), 'Add entry'));
  assert.equal(buttonNamed(p.box(), 'Close').inertNow, false);
  assert.equal(p.field('payee').value, '');
  click(buttonNamed(p.box(), 'Close'));
  await settle(() => !p.box());
  await p.idle();
  assert.equal(document.activeElement, p.opener());
  await p.open();
  assert.equal(p.field('payee').value, '');
  p.fill('Second', '4');
  click(buttonNamed(p.box(), 'Add entry'));
  click(buttonNamed(p.box(), 'Close'));
  await settle(() => !p.box());
  await p.open();
  type(p.field('payee'), 'Third');
  await p.idle();
  assert.equal(p.field('payee').value, 'Third');
  assert.deepEqual((await s.entries()).map(e => e.payee), ['First', 'Second']);
  const again = await page(s, '', p.kept);
  await again.open();
  assert.equal(again.field('payee').value, 'Third');
});

test('an entry that was not added is said in the window, even after typing on', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  await p.open();
  p.fill('Lost', '3');
  s.control.fail = true;
  click(buttonNamed(p.box(), 'Add entry'));
  type(p.field('payee'), 'Next');
  await p.idle();
  s.control.fail = false;
  assert.match(p.box().querySelector('.entry-failed').textContent, /Lost.*not kept/);
  assert.match(p.root.textContent, /Not added to Example Checking.*Lost/);
});

test('"Put it back" opens the window and files what was there under its own account', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  await p.open();
  p.fill('Lost', '3');
  s.control.fail = true;
  await p.add();
  s.control.fail = false;
  p.choose('');
  type(p.field('payee'), 'No account yet');
  await p.close();
  const putBack = async name => {
    const item = p.root.querySelectorAll('.failed .warnings').find(n => n.textContent.includes(name));
    click(buttonNamed(item, 'Put it back'));
    await settle(() => p.box() && p.field('payee').value === name);
  };
  await putBack('Lost');
  assert.equal(p.field('accountId').value, s.checking);
  assert.match(p.root.textContent, /no account chosen.*No account yet/i);
  assert.doesNotMatch(p.root.textContent, /missing account/);
  p.choose(s.savings);
  await p.close();
  await putBack('No account yet');
  assert.equal(p.field('accountId').value, '');
  assert.match(p.root.textContent, /Not added to Example Savings.*Lost/);
});

test('an account closed in another tab is taken off the window, and nothing typed is lost', async () => {
  const s = await basics();
  const p = await page(s, '');
  await p.open();
  p.choose(s.savings);
  p.fill('Typing', '3');
  p.field('payee').focus();
  await s.ok(R.closeAccount, { id: s.savings, closedDate: '2026-02-01', override: true, balanceCents: 100000 });
  p.hear();
  await settle(() => p.field('accountId').value === '');
  await p.add();
  assert.equal((await s.entries()).length, 0);
  assert.equal(p.field('accountId').value, '');
  assert.equal(p.field('payee').value, 'Typing');
  assert.match(p.box().querySelector('.field.account').textContent, /Example Savings is closed/);
  // Not replaced by a default on the next opening either.
  await p.close();
  await p.go(`#a/${s.checking}`);
  await p.open();
  assert.equal(p.field('accountId').value, '');
});

test('an account closed where this window has not heard of it is still refused', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.savings}`);
  await p.open();
  p.fill('Late', '3');
  await s.ok(R.closeAccount, { id: s.savings, closedDate: '2026-02-01', override: true, balanceCents: 100000 });
  await p.add();
  assert.equal((await s.entries()).length, 0);
  assert.match(p.root.textContent, /Not added to Example Savings.*Late.*closed/);
});

test('a transfer to the account itself is refused by the field', async () => {
  const s = await basics();
  const p = await page(s, '');
  await p.open();
  type(p.field('payee'), 'Example Savings');
  p.field('payee').focus();
  press('Tab');
  type(p.field('outflow'), '3');
  p.choose(s.savings);
  await p.add();
  assert.equal((await s.entries()).length, 0);
  assert.match(p.box().querySelector('.field.account').textContent, /two different accounts/);
  p.choose(s.checking);
  await p.add();
  assert.deepEqual((await s.entries()).map(e => [e.fromAccountId, e.toAccountId]), [[s.checking, s.savings]]);
});

test('a half-typed entry kept for one account by the earlier form is listed, not lost', async () => {
  const s = await basics();
  const session = memoryStorage();
  session.setItem(`gonkulator:${S.APP_ID}:/t/:draft:${s.savings}`, JSON.stringify(
    { accountId: s.savings, date: '2026-02-01', payee: 'Earlier', outflow: '3', inflow: '', memo: '', splits: [] }));
  const p = await page(s, '', { local: memoryStorage(), session });
  assert.match(p.root.textContent, /Not added to Example Savings.*Earlier/);
  assert.equal(session.getItem(`gonkulator:${S.APP_ID}:/t/:draft:${s.savings}`), null);
});

const notice = p => p.box().querySelector('.entry-failed').textContent;

test('the window goes on naming a failed entry after a later one is added', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  await p.open();
  p.fill('Lost', '3');
  s.control.failOnce = true;
  click(buttonNamed(p.box(), 'Add entry'));
  p.fill('Kept', '4');
  press('Enter');
  await settle();
  await p.idle();
  assert.deepEqual((await s.entries()).map(e => e.payee), ['Kept']);
  assert.match(notice(p), /Lost/);
});

test('the window still names a failed entry after more is typed, and drops it once it is put back', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  await p.open();
  p.fill('Lost', '3');
  s.control.fail = true;
  await p.add();
  s.control.fail = false;
  type(p.field('memo'), 'm');
  assert.match(notice(p), /Lost/);
  type(p.field('memo'), '');
  await p.close();
  click(buttonNamed(p.root.querySelector('.failed'), 'Put it back'));
  await settle(() => p.box() && p.field('payee').value === 'Lost');
  assert.equal(notice(p), '');
});

test('the button comes before the page in Tab order, and no window stays over a storage failure', async () => {
  const s = await basics();
  const p = await page(s, `#a/${s.checking}`);
  const order = p.root.children;
  assert.ok(order.indexOf(p.opener()) < order.findIndex(n => n.tagName === 'MAIN'));
  await p.open();
  const box = p.box();
  // As after a write that finds the data can no longer be changed, and then cannot be read.
  s.store.change = async () => ({ ok: false, code: 'read-only', message: 'Read only.' });
  s.store.load = async () => { throw new Error('gone'); };
  p.fill('Any', '1');
  click(buttonNamed(box, 'Add entry'));
  await settle(() => /could not be used/.test(p.root.textContent));
  assert.equal(box.isConnected, false);
});

const close = (s, id) => s.ok(R.closeAccount, { id, closedDate: '2026-02-01', override: true, balanceCents: 100000 });
const accountNote = p => p.box().querySelector('.field.account').querySelector('.field-problem').textContent;
const payeeNote = p => p.field('payee').parentElement.querySelector('.field-problem').textContent;

// A half-typed transfer from checking to savings, with a charge, in a closed window.
async function halfTransfer() {
  const s = await basics();
  await s.ok(R.addCategory, { name: 'Fees', kind: 'expense' });
  const p = await page(s, `#a/${s.checking}`);
  await p.open();
  p.fill('Transfer: Example Savings', '5');
  type(p.field('charge'), '1');
  type(p.field('chargeCategory'), 'Fees');
  p.field('chargeCategory').fire('blur');
  await p.close();
  return { s, p };
}

test('a transfer into an account closed where the window has not heard of it is not written', async () => {
  const { s, p } = await halfTransfer();
  await p.open();
  await close(s, s.savings);
  await p.add();
  assert.equal((await s.entries()).length, 0);
  assert.match(p.root.textContent, /Not added to Example Checking.*Example Savings is closed or gone/);
  const item = p.root.querySelector('.failed .warnings');
  click(buttonNamed(item, 'Put it back'));
  await settle();
  assert.match(p.root.querySelector('.failed').textContent, /Example Savings is closed. Reopen it/);
});

test('the other account of a half-typed transfer closes: it is taken off, and nothing is added until chosen', async () => {
  for (const reload of [false, true]) {
    const { s, p: first } = await halfTransfer();
    let p = first;
    await close(s, s.savings);
    p.hear();
    await settle();
    await settle();
    if (reload) p = await page(s, `#a/${s.checking}`, p.kept);
    await p.open();
    assert.equal(p.box().querySelector('.field.transfer'), null);
    assert.match(payeeNote(p), /Example Savings is closed.*charge/, `reload ${reload}`);
    assert.equal(p.field('accountId').value, s.checking);
    assert.equal(p.field('outflow').value, '5');
    // Typing elsewhere does not lift the block.
    type(p.field('memo'), 'm');
    await p.add();
    assert.equal((await s.entries()).length, 0);
    assert.match(payeeNote(p), /Example Savings is closed/);
    type(p.field('payee'), 'Shop');
    type(p.field('category'), 'Fees');
    p.field('category').fire('blur');
    await p.add();
    assert.deepEqual((await s.entries()).map(e => [e.type, e.payee]), [['entry', 'Shop']]);
  }
});

test('choosing another account after the loss makes the transfer again, with its charge', async () => {
  const { s, p } = await halfTransfer();
  const third = (await s.ok(R.addAccount,
    { name: 'Example Third', type: 'checking', openingBalanceCents: 0, openingDate: '2026-01-01' })).id;
  await close(s, s.savings);
  p.hear();
  await settle();
  await settle();
  await p.open();
  type(p.field('payee'), 'Transfer: Example Third');
  p.field('payee').fire('blur');
  assert.equal(p.field('charge').value, '1');
  await p.add();
  assert.deepEqual((await s.entries()).filter(e => e.type === 'transfer').map(e => e.toAccountId), [third]);
});

test('an account lost from a half-typed entry stays lost, and said, over a reload', async () => {
  for (const onScreen of [true, false]) {
    const s = await basics();
    let p = await page(s, `#a/${s.savings}`);
    await p.open();
    p.fill('Rent', '5');
    await p.close();
    await close(s, s.savings);
    p.hear();
    await settle();
    await settle();
    p.kept.local.setItem(`gonkulator:${S.APP_ID}:/t/:lastAccount`, s.checking);
    p = await page(s, onScreen ? `#a/${s.checking}` : '', p.kept);
    await p.open();
    assert.equal(p.field('accountId').value, '', `on screen ${onScreen}`);
    assert.match(accountNote(p), /Example Savings is closed/);
    await p.add();
    assert.equal((await s.entries()).length, 0);
    assert.match(accountNote(p), /Example Savings is closed/);
    p.choose(s.checking);
    await p.add();
    assert.deepEqual((await s.entries()).map(e => e.accountId), [s.checking]);
    // The next, empty form takes the default as ever.
    await p.close();
    await p.open();
    assert.equal(p.field('accountId').value, s.checking);
  }
});

test('a form set aside with its account or other account lost still says so when put back', async () => {
  const { s, p } = await halfTransfer();
  await close(s, s.savings);
  p.hear();
  await settle();
  await settle();
  await p.open();
  p.choose(s.checking);
  s.control.fail = true;
  p.fill('Lost', '3');
  await p.add();
  s.control.fail = false;
  p.fill('', '9');
  type(p.field('memo'), 'aside');
  const putBack = async memo => {
    await p.close();
    const item = p.root.querySelectorAll('.failed .warnings').find(n => n.textContent.includes(memo));
    click(buttonNamed(item, 'Put it back'));
    await settle(() => p.box() && p.field('outflow').value !== '');
  };
  // A half-typed transfer again, whose other account then goes while it is set aside in the window.
  await p.close();
  const third = (await s.ok(R.addAccount,
    { name: 'Example Third', type: 'checking', openingBalanceCents: 100000, openingDate: '2026-01-01' })).id;
  p.hear();
  await settle();
  await p.open();
  type(p.field('payee'), 'Transfer: Example Third');
  p.field('payee').fire('blur');
  await close(s, third);
  p.hear();
  await settle();
  await settle();
  assert.match(payeeNote(p), /Example Third is closed/);
  await putBack('Lost');
  await putBack('aside');
  assert.equal(p.field('memo').value, 'aside');
  assert.match(payeeNote(p), /Example Third is closed/);
});
