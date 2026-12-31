// Google Drive on screen, against a pretend Drive. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { memoryBackend, openStore } from '../app/kit/store.js';
import * as S from '../app/js/schema.js';
import { startApp } from '../app/js/ui/start.js';
import { buttonNamed, click, document, install, settle } from './dom-stub.js';
import { fakeDrive, fakeGoogle } from './fakedrive.js';

// Nothing here may reach the network.
globalThis.fetch = async url => { throw new Error(`A real request was tried: ${url}`); };

const storage = () => {
  const memory = new Map();
  return { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) };
};

// One device without file pickers, as a phone. `config` is what the site's settings file holds; null has none.
async function tab({ config = '{"clientId":"client-1"}', drive = fakeDrive(), backend = memoryBackend() } = {}) {
  install();
  globalThis.location = { hash: '', pathname: '/t/', search: '' };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const root = document.createElement('div');
  document.body.append(root);
  const store = openStore({ manifest: S.manifest, backend });
  const google = fakeGoogle(drive);
  const downloads = [];
  const env = {
    location: globalThis.location, history: { replaceState() {} }, google, driveScript: async () => {},
    fetch: async (url, init) => {
      if (url !== 'drive-config.json') return drive.fetch(url, init);
      return { ok: config !== null, status: config === null ? 404 : 200, json: async () => JSON.parse(config) };
    },
  };
  const running = startApp({ root, store, env, folder: '/t/', save: (text, name) => downloads.push({ text, name }) });
  await running.started;
  const t = {
    root, store, drive, google, downloads, backend, saving: running.saving,
    button: name => buttonNamed(root, name),
    save: () => root.querySelector('button.save'),
    line: () => root.querySelector('.savebar .target')?.textContent,
    said: () => { const s = root.querySelector('.said'); return s && !s.hidden ? s.textContent : ''; },
    colour: () => ['blue', 'yellow', 'green'].find(c => t.save()?.classList.contains(c)) ?? null,
  };
  await settle();
  return t;
}
const dialogNamed = title => document.querySelectorAll('dialog[open]')
  .find(d => d.querySelector('h2').textContent.startsWith(title)) ?? null;
const submitOf = box => box.querySelector('[type=submit]');
const until = check => settle(check);

async function newRegister(options) {
  const t = await tab(options);
  click(t.button('Start a new register'));
  await until(() => t.save() && !t.save().disabled && t.colour());
  return t;
}

test('with no client ID there is no Drive item anywhere and Google is not asked', async () => {
  for (const config of [null, '{"clientId":""}']) {
    const first = await tab({ config });
    assert.ok(!first.button('Open from Google Drive') || first.button('Open from Google Drive').hidden);
    const t = await newRegister({ config });
    for (const name of ['Open from Google Drive', 'Save as to Drive', 'Save a copy to Drive', 'Google Drive', 'This device']) {
      assert.equal(t.button(name), null, name);
    }
    assert.deepEqual([t.drive.calls.length, t.google.asked], [0, 0]);
  }
});

test('choosing Google Drive and pressing Quick Save leads to Save as to Drive, then writes it', async () => {
  const t = await newRegister();
  await until(() => t.button('Google Drive'));
  click(t.button('Google Drive'));
  await until(() => /Google Drive/.test(t.line()));
  assert.equal(t.drive.calls.length, 0);
  click(t.save());
  await until(() => dialogNamed('Save as to Drive'));
  click(submitOf(dialogNamed('Save as to Drive')));
  assert.equal(t.google.asked, 1, 'signed in from the click');
  await until(() => t.colour() === 'blue');
  assert.equal(t.drive.files.size, 1);
  assert.match(t.line(), /in Google Drive\.$/);
  assert.equal(t.downloads.length, 0);
  click(t.button('Save a copy to Drive'));
  await until(() => /Saved a copy to Google Drive/.test(t.said()));
  assert.equal(t.drive.files.size, 2);
});

test('a second device opens the file from the first screen', async () => {
  const drive = fakeDrive();
  const one = openStore({ manifest: S.manifest, backend: memoryBackend() });
  await one.create(S.createRegister({ fileId: 'file-a' }));
  drive.add('d1', 'register.json', (await one.exportText()).text);
  const t = await tab({ drive });
  await until(() => t.button('Open from Google Drive') && !t.button('Open from Google Drive').hidden);
  click(t.button('Open from Google Drive'));
  await until(() => dialogNamed('Open from Google Drive'));
  const box = dialogNamed('Open from Google Drive');
  click(submitOf(box));
  await until(() => /Choose a file/.test(box.textContent));
  const radio = box.querySelector('input[type=radio]');
  radio.checked = true;
  radio.fire('change');
  click(submitOf(box));
  await until(() => dialogNamed('Open register.json'));
  click(submitOf(dialogNamed('Open register.json')));
  await until(() => t.save() && t.colour() === 'blue');
  assert.match(t.line(), /register\.json in Google Drive/);
});

test('with the settings gone, a Drive target is kept, the screen says so, and this device can be chosen', async () => {
  const t = await newRegister();
  await until(() => t.button('Google Drive'));
  click(t.button('Google Drive'));
  await until(() => /Google Drive/.test(t.line()));
  const again = await tab({ config: null, backend: t.backend, drive: t.drive });
  await until(() => /cannot be used now/.test(again.line() ?? ''));
  assert.equal(again.button('Open from Google Drive'), null);
  click(again.button('This device'));
  await until(() => /downloads/.test(again.line()));
});

test('a written-over save still waiting has its own button, whatever Quick Save writes to', async () => {
  const t = await newRegister();
  await until(() => t.button('Google Drive'));
  const merge = () => t.button('Merge written-over save');
  assert.equal(merge().hidden, true);
  click(t.button('Google Drive'));
  await until(() => /Google Drive/.test(t.line()));
  click(t.save());
  await until(() => dialogNamed('Save as to Drive'));
  click(submitOf(dialogNamed('Save as to Drive')));
  await until(() => t.colour() === 'blue');
  const file = t.drive.only();
  const other = t.drive.write(file.id, t.drive.text(file.id));
  const files = await t.store.getDevice('files');
  await t.store.setDevice('files', {
    ...files, known: files.known.map(one => ({ ...one, lost: [{ revision: other.id, date: other.modifiedDate }] })),
  });
  click(t.button('This device'));
  await until(() => merge().hidden === false && t.colour() === 'yellow');
  click(merge());
  await until(() => /Nothing from a written-over save is missing/.test(t.said()));
  await until(() => merge().hidden === true);
});
