// A box for a quantity of Bitcoin: the unit it is typed in, and a line saying it in the other one.

import { UNITS, otherUnit, quantityText, readQuantity } from '../btc.js';
import { el, field, select } from './dom.js';

// The three parts round `box`, whose label is the caller's `words` element. `changed()` after the unit is chosen.
// `filled()` says that the box holds what the app put there: that alone is written again in the new unit, so that the
// figure stays. What the user typed is never converted.
export function quantityParts(box, { name, unit = 'sats', changed = () => {}, filled = () => false }) {
  const choice = select(name, UNITS, unit);
  const words = el('span', {});
  const echo = el('p', { class: 'note quantity-echo', role: 'status' });
  const unitField = field('Unit', choice);
  const boxField = el('label', { class: 'field' }, words, box);
  let was = unit;
  let label = '';
  const say = () => {
    words.textContent = `${label}, in ${choice.value === 'btc' ? 'BTC' : 'satoshis'}`;
    echo.textContent = otherUnit(box.value, choice.value, filled());
  };
  choice.addEventListener('change', () => {
    const found = filled() && readQuantity(box.value, was, true);
    was = choice.value;
    if (found && found.ok) box.value = quantityText(found.sats, was);
    changed(was);
    say();
  });
  box.addEventListener('input', () => { if (!unitField.hidden) echo.textContent = otherUnit(box.value, choice.value, filled()); });
  return {
    choice, unitField, boxField, echo, nodes: [unitField, boxField, echo],
    // After the label, the box or the unit is set from outside. `coin` false: the box is for dollars just now.
    draw(text, { coin = true, hidden = false } = {}) {
      label = text;
      was = choice.value;
      say();
      if (!coin) words.textContent = text;
      unitField.hidden = echo.hidden = hidden || !coin;
      boxField.hidden = hidden;
    },
  };
}
