// A match board: items on two sides, the candidate pairs between them, and what a person has chosen. It knows nothing
// of what the items are; the caller gives candidates with their reasons and strength. Pure.
//
// A candidate is {a, b, score, strong, decisive, ...}: `a` an item of one side, `b` of the other. `strong` says the
// evidence is enough where nothing else fits; `decisive` that it settles the matter though something else does. Each
// item is used once. Nothing is chosen for the person where more than one could fit.

export const pairKey = (a, b) => JSON.stringify([a, b]);

// {cards, loose, counts: {likely, check, unmatched}, stale}
// cards: {a, b, sure: 'likely' | 'check', picked, chosen, ambiguous, candidate, options}. `chosen` false: `a` and `b`
// are only the first suggestion. `options` are all the candidates of either item, each with `takenElsewhere`.
// loose: {id, options}: items with a candidate that no card holds, and the `lonely` ones that have none.
// `picks` is {a: b}; `refused` holds pair keys; `dismissed` item IDs. `stale` lists picks that are no longer offered.
export function board({ candidates, picks = {}, refused = new Set(), dismissed = new Set(), lonely = [] }) {
  const offered = candidates.filter(c => !dismissed.has(c.a) && !dismissed.has(c.b));
  const open = offered.filter(c => !refused.has(pairKey(c.a, c.b)));
  const place = new Map(candidates.map((c, i) => [c, i]));
  const ranked = [...open].sort((x, y) => (y.score ?? 0) - (x.score ?? 0) || place.get(x) - place.get(y));
  const byItem = new Map();
  for (const c of ranked) {
    for (const id of [c.a, c.b]) byItem.set(id, [...(byItem.get(id) ?? []), c]);
  }

  const used = new Set();
  const cards = [];
  const stale = [];
  const take = (c, picked) => {
    used.add(c.a);
    used.add(c.b);
    // In the order given, so that choosing one moves nothing.
    const options = [...new Set([...byItem.get(c.a), ...byItem.get(c.b)])].sort((x, y) => place.get(x) - place.get(y));
    const ambiguous = options.length > 1;
    const likely = !picked && (c.decisive || (!ambiguous && c.strong));
    cards.push({
      a: c.a, b: c.b, candidate: c, picked, ambiguous, options,
      chosen: picked || likely || !ambiguous,
      sure: likely ? 'likely' : 'check',
    });
  };
  for (const [a, b] of Object.entries(picks)) {
    const c = open.find(one => one.a === a && one.b === b);
    if (!c || used.has(a) || used.has(b)) stale.push(a);
    else take(c, true);
  }
  // Decisive ones first, so that no weaker pair takes an item of theirs.
  for (const c of [...ranked.filter(c => c.decisive), ...ranked]) {
    if (!used.has(c.a) && !used.has(c.b)) take(c, false);
  }
  const order = { check: 0, likely: 1 };
  const first = card => place.get(card.options[0]);
  cards.sort((x, y) => order[x.sure] - order[y.sure] || first(x) - first(y));

  const elsewhere = c => used.has(c.a) || used.has(c.b);
  for (const card of cards) {
    card.options = card.options.map(c => ({
      ...c, takenElsewhere: [c.a, c.b].some(id => id !== card.a && id !== card.b && used.has(id)),
    }));
  }
  const left = new Set([...candidates.flatMap(c => [c.a, c.b]), ...lonely]
    .filter(id => !used.has(id) && !dismissed.has(id)));
  const loose = [...left].map(id => ({
    id, options: (byItem.get(id) ?? []).map(c => ({ ...c, takenElsewhere: elsewhere(c) })),
  }));
  const likely = cards.filter(c => c.sure === 'likely').length;
  return { cards, loose, stale, counts: { likely, check: cards.length - likely, unmatched: loose.length } };
}
