import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDialog } from '../app/js/ui/dom.js';

function page() {
  const classes = new Set();
  const open = new Set();
  const ownerDocument = {
    documentElement: { classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
    } },
    querySelector(selector) {
      assert.equal(selector, 'dialog[open]');
      return open.values().next().value;
    },
  };
  function dialog() {
    let onClose;
    return {
      ownerDocument,
      showModal() { open.add(this); },
      addEventListener(name, fn) {
        if (name === 'close') onClose = fn;
      },
      close() {
        open.delete(this);
        onClose();
      },
    };
  }
  return { classes, open, dialog };
}

test('opening and closing a dialog locks and releases page scrolling', () => {
  const { classes, open, dialog } = page();
  const box = dialog();
  openDialog(box);
  assert.ok(open.has(box));
  assert.ok(classes.has('dialog-open'));
  box.close();
  assert.ok(!classes.has('dialog-open'));
});

test('the page stays locked until the last dialog closes', () => {
  const { classes, dialog } = page();
  const first = dialog();
  const second = dialog();
  openDialog(first);
  openDialog(second);
  second.close();
  assert.ok(classes.has('dialog-open'));
  first.close();
  assert.ok(!classes.has('dialog-open'));
});

test('the stylesheet hides page overflow while a dialog is open', () => {
  const css = readFileSync(new URL('../app/css/app.css', import.meta.url), 'utf8');
  assert.match(css, /html\.dialog-open,\s*html\.dialog-open body\s*\{[^}]*overflow:\s*hidden/);
});
