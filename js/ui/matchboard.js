// The cards of a match board (matching.js): the ones to check first, each with why, every candidate to choose from, and
// what can be said about it. It knows nothing of what the items are: the caller describes them and names the sides.

import { button, el } from './dom.js';

const PAGE = 30;
const card = (...children) => el('li', { class: 'budget-row match-card' }, ...children);
const greyed = (node, off) => {
  node.disabled = off;
  return node;
};
const badge = (text, warn) => el('span', { class: `badge${warn ? ' warn' : ''}` }, text);

// `found` is what board() gave. `words` {a, b, away, apply, refuse}; `item(id, heading)` is a node about one item.
// `on` {choose(candidate), apply(card), refuse(card), away(id), setAside(id)}. `limits` is kept by the caller, and
// `redraw` draws again after "Show more".
export function matchCards({ found, words, item, on, limits, redraw }) {
  function paged(name, list, row) {
    const limit = limits[name] ?? PAGE;
    return [el('ul', { class: 'budget-rows' }, list.slice(0, limit).map(row)),
      list.length > limit && button(`Show more (${list.length - limit} not shown)`, () => {
        limits[name] = limit + PAGE;
        redraw();
      }, { class: 'button small', name: `more-${name}` })];
  }

  const side = (id, heading, name) => el('div', { class: 'match-side' }, item(id, heading),
    el('div', { class: 'budget-actions' }, button(words.away, () => on.away(id), { class: 'button small', name }),
      on.never && button('Never for this payee', () => on.never(id), { class: 'button small', name: `never-${name}` })));

  // The candidates to choose from. `shown` are the two items the card shows: only what differs is said again.
  function choices(options, name, shown, chosen) {
    return el('fieldset', { class: 'match-options' }, el('legend', {}, 'Which go together?'), options.map((c, i) => {
      const radio = el('input', { type: 'radio', name, value: String(i) });
      radio.checked = c === chosen;
      radio.addEventListener('change', () => on.choose(c));
      const other = [c.a !== shown[0] && item(c.a, words.a), c.b !== shown[1] && item(c.b, words.b)].filter(Boolean);
      return el('label', { class: 'check match-option' }, radio, el('div', {},
        other.length ? other : el('p', {}, 'The two shown above'),
        c.takenElsewhere && el('p', { class: 'note' }, 'On another card now; choosing it here takes it from there.'),
        other.length > 0 && el('p', { class: 'note' }, c.reasons.join('. '), '.')));
    }));
  }

  const cardRow = (one, i) => card(
    one.picked ? badge('Your choice') : one.sure === 'likely' ? badge('Likely') : badge('Check this', true),
    side(one.a, words.a, `away-a-${i}`), side(one.b, words.b, `away-b-${i}`),
    el('p', { class: 'note match-why' }, one.chosen ? 'Why: ' : 'Suggested, not chosen: ', one.reasons.join('. '), '.'),
    one.ambiguous && !one.picked && el('p', { class: 'problem' }, 'More than one could fit. Check which.'),
    !one.ambiguous && one.sure === 'check' && !one.picked && el('p', { class: 'note' }, words.weak),
    one.cautions.map(text => badge(text, true)),
    one.ambiguous && choices(one.options, `option-${i}`, [one.a, one.b],
      one.chosen ? one.options.find(c => c.a === one.a && c.b === one.b) : null),
    el('div', { class: 'budget-actions' },
      greyed(button(words.apply, () => on.apply(one), { class: 'button small primary', name: `make-${i}` }), !one.chosen),
      button(words.refuse, () => on.refuse(one), { class: 'button small', name: `refuse-${i}` })));

  const looseRow = (one, i) => card(
    on.select && el('label', { class: 'check' }, el('input', { type: 'checkbox',
      onchange: event => on.select(one.id, event.target.checked) }), 'Select'),
    side(one.id, '', `away-l-${i}`),
    one.options.length ? choices(one.options, `loose-${i}`, [one.options[0].a === one.id ? one.id : null,
      one.options[0].b === one.id ? one.id : null], null) : el('p', { class: 'note' }, words.none),
    el('div', { class: 'budget-actions' },
      on.categorise && button('Categorise', () => on.categorise(one.id), { class: 'button small' }),
      button('Not this time', () => on.setAside(one.id), { class: 'button small', name: `aside-${i}` })));

  return {
    cards: found.cards.length ? paged('cards', found.cards, cardRow) : [],
    loose: found.loose.length ? paged('loose', found.loose, looseRow) : [],
  };
}
