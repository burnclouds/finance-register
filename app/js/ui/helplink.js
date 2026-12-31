// A link to the help. It opens in a tab of its own: nothing open or half typed is left behind.

import { el } from './dom.js';

export const helpLink = (label, more = {}) =>
  el('a', { href: 'help.html', target: '_blank', rel: 'noopener', ...more }, label);
