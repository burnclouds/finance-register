import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTheme, setThemeChoice, themeChoice } from '../app/js/theme.js';

test('missing and invalid preferences follow the system', t => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) };
  t.after(() => delete globalThis.localStorage);
  assert.equal(themeChoice(), 'system');
  values.set('finance-register:theme', 'blue');
  assert.equal(themeChoice(), 'system');
});

test('each choice is saved on this device', t => {
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
  };
  t.after(() => delete globalThis.localStorage);
  for (const choice of ['light', 'dark', 'system']) {
    setThemeChoice(choice);
    assert.equal(values.get('finance-register:theme'), choice);
    assert.equal(themeChoice(), choice);
  }
});

test('system removes the explicit theme', t => {
  const dataset = {};
  globalThis.document = { documentElement: { dataset } };
  t.after(() => delete globalThis.document);
  applyTheme('light');
  assert.equal(dataset.theme, 'light');
  applyTheme('dark');
  assert.equal(dataset.theme, 'dark');
  applyTheme('system');
  assert.equal('theme' in dataset, false);
});

test('blocked storage falls back to system', t => {
  const blocked = () => { throw new Error('Storage blocked'); };
  globalThis.localStorage = { getItem: blocked, setItem: blocked };
  t.after(() => delete globalThis.localStorage);
  setThemeChoice('dark');
  assert.equal(themeChoice(), 'system');
});
