// A box that is typed into, with a list of choices under it. What is typed is never replaced unless a choice is picked.

import { el } from './dom.js';

const MOST = 12;
let count = 0;

// `options(text)` gives [{label, note?, action?, always?, ...}]; `always` rows are never cut off. `onType(text)` on typing, `onPick(item)` on a choice.
export function combo({ name, label, value = '', options, onType, onPick, onLeave, attrs = {} }) {
  const id = `combo-${count += 1}`;
  const text = el('input', {
    type: 'text', id, name, autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-autocomplete': 'list',
    'aria-expanded': 'false', 'aria-controls': `${id}-list`, ...attrs,
  });
  text.value = value;
  const list = el('ul', { class: 'combo-list', id: `${id}-list`, role: 'listbox', 'aria-label': label, hidden: true });
  const node = el('div', { class: 'field combo' }, el('label', { for: id }, label), text, list);
  let rows = [];
  // The highlighted row, only ever by an arrow key.
  let at = -1;

  const highlight = index => {
    at = index;
    [...list.children].forEach((item, i) => item.setAttribute('aria-selected', String(i === at)));
    if (at < 0) text.removeAttribute('aria-activedescendant');
    else {
      text.setAttribute('aria-activedescendant', list.children[at].id);
      list.children[at].scrollIntoView({ block: 'nearest' });
    }
  };
  const close = () => {
    rows = [];
    list.replaceChildren();
    list.hidden = true;
    text.setAttribute('aria-expanded', 'false');
    highlight(-1);
  };
  const pick = row => {
    close();
    onPick(row);
  };
  // `query` is what to narrow by: nothing on a first look, so that a choice already made does not hide the rest.
  const show = query => {
    const all = options(query);
    const actions = all.filter(o => o.action);
    const found = all.filter(o => !o.action);
    let room = MOST;
    const kept = found.filter(o => o.always || (room -= 1) >= 0);
    rows = [...kept, ...actions];
    list.replaceChildren(...rows.map((row, i) => el('li', {
      role: 'option', id: `${id}-${i}`, class: row.action ? 'action' : '', 'aria-selected': 'false',
      onclick: () => pick(row),
    }, row.label, row.note && el('span', { class: 'note' }, row.note))),
    ...(found.length > kept.length ? [el('li', { class: 'more', 'aria-disabled': 'true' }, 'Keep typing to narrow.')] : []));
    list.hidden = !list.childElementCount;
    text.setAttribute('aria-expanded', String(!list.hidden));
    highlight(-1);
  };

  text.addEventListener('input', () => {
    onType?.(text.value);
    show(text.value);
  });
  text.addEventListener('click', () => {
    if (list.hidden) show('');
  });
  text.addEventListener('blur', () => {
    close();
    onLeave?.(text.value);
  });
  text.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) {
        show('');
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (rows.length) highlight(at < 0 && step < 0 ? rows.length - 1 : (at + step + rows.length) % rows.length);
    } else if (event.key === 'Enter' && at >= 0) {
      event.preventDefault();
      pick(rows[at]);
    } else if (event.key === 'Enter') {
      close();
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  // Pressing in the list leaves the focus, and a phone its keyboard, in the box.
  list.addEventListener('mousedown', event => event.preventDefault());

  return { node, text, set: next => { text.value = next; close(); } };
}
