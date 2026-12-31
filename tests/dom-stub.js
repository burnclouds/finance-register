// Just enough DOM for the screen modules to run under `node --test`. It does not lay out, and it does not type into
// boxes by itself: `type`, `press` and `click` below do what a browser would.

const BUBBLES_NOT = new Set(['blur', 'focus', 'close']);

class Node {
  constructor(tag) {
    this.ownerDocument = document;
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.listeners = [];
    this.inert = false;
    this.text = '';
    this.held = undefined;
    this.checked = false;
  }

  get children() { return this.childNodes.filter(n => n.tagName !== '#TEXT'); }
  get childElementCount() { return this.children.length; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get isConnected() { return this === document.body || Boolean(this.parentElement?.isConnected); }
  get textContent() { return this.tagName === '#TEXT' ? this.text : this.childNodes.map(n => n.textContent).join(''); }
  set textContent(value) { this.replaceChildren(...(value === '' ? [] : [String(value)])); }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }

  get value() {
    if (this.held !== undefined) return this.held;
    if (this.tagName === 'SELECT') return this.children[0]?.getAttribute('value') ?? '';
    return this.getAttribute('value') ?? '';
  }
  set value(value) { this.held = String(value); }

  get classList() {
    const names = () => new Set((this.getAttribute('class') ?? '').split(' ').filter(Boolean));
    return {
      add: name => this.classList.toggle(name, true),
      remove: name => this.classList.toggle(name, false),
      contains: name => names().has(name),
      toggle: (name, on) => {
        const set = names();
        const wanted = on ?? !set.has(name);
        set[wanted ? 'add' : 'delete'](name);
        this.setAttribute('class', [...set].join(' '));
      },
    };
  }

  adopt(child) {
    const node = typeof child === 'string' || typeof child === 'number' ? textNode(String(child)) : child;
    node.detach();
    node.parentElement = this;
    return node;
  }
  detach() {
    const parent = this.parentElement;
    if (!parent) return;
    const lost = this.contains(document.activeElement) ? document.activeElement : null;
    if (lost) document.activeElement = document.body;
    parent.childNodes.splice(parent.childNodes.indexOf(this), 1);
    this.parentElement = null;
    if (lost) lost.fire('blur');
  }
  append(...nodes) { for (const node of nodes) { const own = this.adopt(node); this.childNodes.push(own); } }
  replaceChildren(...nodes) {
    for (const node of [...this.childNodes]) node.detach();
    this.append(...nodes);
  }
  remove() { this.detach(); }
  contains(node) {
    for (let one = node; one; one = one.parentElement) if (one === this) return true;
    return false;
  }

  addEventListener(type, listener, capture = false) { this.listeners.push({ type, listener, capture }); }
  // Fires an event and returns it.
  fire(type, more = {}) {
    const event = {
      type, target: this, timeStamp: performance.now(), defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...more,
    };
    const path = [];
    for (let one = this; one; one = one.parentElement) path.push(one);
    if (this.isConnected) path.push(document);
    const run = (node, capture) => {
      for (const one of [...node.listeners]) if (one.type === type && one.capture === capture) one.listener(event);
    };
    for (const node of [...path].reverse()) if (!event.stopped) run(node, true);
    for (const node of BUBBLES_NOT.has(type) ? [this] : path) if (!event.stopped) run(node, false);
    return event;
  }

  get inertNow() { return this.inert || Boolean(this.parentElement?.inertNow); }
  focus() {
    if (!this.isConnected || this.inertNow || document.activeElement === this) return;
    const before = document.activeElement;
    document.activeElement = this;
    before?.fire?.('blur');
  }
  select() {}
  scrollIntoView() {}
  showModal() { this.setAttribute('open', ''); }
  close() {
    this.removeAttribute('open');
    queueMicrotask(() => this.fire('close'));
  }

  matches(selector) {
    return selector.split(',').some(one => {
      const chain = one.trim().split(/\s+/);
      const fits = (node, part) => {
        const tokens = part.match(/\[[^\]]*\]|\.[\w-]+|^[\w-]+/g) ?? [];
        return node.tagName !== '#TEXT' && tokens.every(token => {
          if (token.startsWith('.')) return node.classList.contains(token.slice(1));
          if (!token.startsWith('[')) return node.tagName === token.toUpperCase();
          const [name, value] = token.slice(1, -1).split('=');
          return value === undefined ? node.hasAttribute(name) : node.getAttribute(name) === value.replace(/^"|"$/g, '');
        });
      };
      if (!fits(this, chain.pop())) return false;
      let above = this.parentElement;
      while (chain.length && above) {
        if (fits(above, chain.at(-1))) chain.pop();
        above = above.parentElement;
      }
      return !chain.length;
    });
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    for (let one = this; one; one = one.parentElement) if (one.matches(selector)) return one;
    return null;
  }
}

const textNode = value => {
  const node = new Node('#text');
  node.text = value;
  return node;
};

export const document = {
  listeners: [],
  body: null,
  activeElement: null,
  createElement: tag => new Node(tag),
  createElementNS: (namespace, tag) => new Node(tag),
  addEventListener(type, listener, capture = false) { this.listeners.push({ type, listener, capture }); },
  querySelector(selector) { return this.body.querySelector(selector); },
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); },
};

export function install() {
  document.documentElement = new Node('html');
  document.body = new Node('body');
  document.activeElement = document.body;
  document.listeners = [];
  globalThis.document = document;
  globalThis.requestAnimationFrame = run => setImmediate(run);
  return document;
}

// ---------------------------------------------------------------- what a user does

// Puts text in a box, as typing does.
export function type(box, text) {
  if (box.inertNow) throw new Error('The box takes no input.');
  box.focus();
  box.value = text;
  box.fire('input');
}

// A key on whatever has the focus. Enter in a box of a form submits it unless something stops it.
export function press(key, more = {}) {
  const target = document.activeElement;
  const event = target.fire('keydown', { key, ...more });
  if (key === 'Enter' && !event.defaultPrevented) {
    if (target.tagName === 'BUTTON' && target.getAttribute('type') !== 'submit') target.fire('click');
    else target.closest('form')?.fire('submit');
  }
  return event;
}

export function click(node) {
  if (!node) throw new Error('Nothing to click.');
  if (node.inertNow) return;
  node.focus();
  const event = node.fire('click');
  if (node.getAttribute('type') === 'submit' && !event.defaultPrevented) node.closest('form')?.fire('submit');
}

export const buttonNamed = (root, label) => root.querySelectorAll('button').find(b => b.textContent === label) ?? null;

// Lets writes, questions and their follow-ups run.
export async function settle(until = () => true) {
  for (let i = 0; i < 400; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 2));
    if (i >= 10 && until()) return;
  }
  throw new Error('It did not settle.');
}
