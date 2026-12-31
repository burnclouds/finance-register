// Printing. A sheet of plain tables is built from the data for what is on show, stands in for the page while the
// browser prints (app.css), and is taken down afterwards.

import { el } from './dom.js';

// A column is a heading, or [heading, 'num' | 'date']. A table with no rows says so.
export function table(heading, columns, rows) {
  const spec = columns.map(column => (Array.isArray(column) ? column : [column, '']));
  return el('section', {},
    heading && el('h2', {}, heading),
    rows.length ? el('table', {},
      el('thead', {}, el('tr', {}, spec.map(([label, cls]) => el('th', { class: cls }, label)))),
      el('tbody', {}, rows.map(row => el('tr', {}, row.map((value, i) => el('td', { class: spec[i][1] }, value))))))
      : el('p', {}, 'None.'));
}

// `build` gives {title, notes, tables} for what is on show, or nothing.
export function createPrinter({ env, build }) {
  let sheet = null;
  let pageTitle = '';
  function clear() {
    if (!sheet) return;
    sheet.remove();
    sheet = null;
    document.body.classList.toggle('has-print', false);
    document.title = pageTitle;
  }
  function show() {
    clear();
    // A window over the page is what is being looked at, so it is left to print as it is.
    if (document.querySelector('dialog[open]')) return;
    const made = build();
    if (!made) return;
    const { title, notes = [], tables } = made;
    sheet = el('div', { class: 'print-sheet' }, el('h1', {}, title), notes.filter(Boolean).map(note => el('p', {}, note)),
      tables);
    document.body.append(sheet);
    document.body.classList.toggle('has-print', true);
    // The browser names a saved PDF after it.
    pageTitle = document.title;
    document.title = title;
  }
  // The browser's own Print command too.
  env.onbeforeprint = show;
  env.onafterprint = clear;
  return {
    clear,
    print() {
      show();
      env.print?.();
    },
  };
}
