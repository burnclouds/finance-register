// Small DOM helpers. Text always goes in as text nodes, never as markup.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === false || value === null || value === undefined) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(c => c !== false && c !== null && c !== undefined));
  return node;
}

export const button = (label, onclick, attrs = {}) => el('button', { type: 'button', class: 'button', onclick, ...attrs }, label);

export const field = (label, control, cls = '') => el('label', { class: `field ${cls}` }, el('span', {}, label), control);

export const input = (name, attrs = {}) => el('input', { type: 'text', name, autocomplete: 'off', ...attrs });

export const amountInput = (name, attrs = {}) => input(name, { inputmode: 'decimal', ...attrs });

export const select = (name, options, value, attrs = {}) => {
  const node = el('select', { name, ...attrs }, options.map(([id, label]) => el('option', { value: id }, label)));
  node.value = value;
  return node;
};

export function openDialog(box) {
  box.showModal();
  const doc = box.ownerDocument;
  doc.documentElement.classList.add('dialog-open');
  box.addEventListener('close', () => {
    if (!doc.querySelector('dialog[open]')) doc.documentElement.classList.remove('dialog-open');
  }, { once: true });
}

// A modal window with a form. `submit` is async: it returns true to close, or keeps the window (and what is typed)
// open and says why through `say`. Resolves to true if submitted, false if cancelled.
// `leave`, where given, is asked before the window is closed without submitting; true lets it close.
export function dialog({ title, body = [], action = 'OK', danger = false, cancel = 'Cancel', submit = () => true,
  cls = '', leave }) {
  return new Promise(resolve => {
    const problem = el('p', { class: 'problem', role: 'alert' });
    const say = text => {
      problem.textContent = text;
      if (text) problem.scrollIntoView({ block: 'nearest' });
    };
    let done = false;
    let working = false;
    const quit = async () => {
      if (!leave || await leave()) box.close();
    };
    const cancelButton = button(cancel, quit);
    const form = el('form', {
      novalidate: true,
      onsubmit: async event => {
        event.preventDefault();
        if (working) return;
        working = true;
        say('');
        try {
          if (await submit(say)) {
            done = true;
            box.close();
          }
        } finally {
          working = false;
        }
      },
    },
    el('h2', { id: 'dialog-title' }, title),
    el('div', { class: 'dialog-body' }, body),
    problem,
    el('div', { class: 'dialog-actions' },
      cancelButton,
      el('button', { type: 'submit', class: `button primary ${danger ? 'danger' : ''}` }, action)));
    const box = el('dialog', { 'aria-labelledby': 'dialog-title', class: cls || null }, form);
    // Escape and the back gesture ask too.
    if (leave) {
      box.addEventListener('cancel', event => {
        event.preventDefault();
        quit();
      });
    }
    box.addEventListener('close', () => {
      box.remove();
      resolve(done);
    });
    document.body.append(box);
    openDialog(box);
    // A question starts on Cancel; a form on its first box.
    // One that asks before closing is long: it starts at its top, with no keyboard raised.
    (leave ? cancelButton : form.querySelector('.dialog-body input, .dialog-body select') ?? cancelButton)
      .focus({ preventScroll: true });
    if (leave) box.scrollTop = 0;
  });
}
