// The name a payee text goes by, from the aliases. An alias is one exact text ({name, sameAs}) or a rule
// ({name, sameAs, match: 'starts' | 'contains'}), and may carry the category of its group (`categoryId`). The text
// on an entry is never changed. Pure.

import { liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { manifest, normalizePayee } from './schema.js';

export const RULE_KINDS = ['starts', 'contains'];
export const isRule = alias => RULE_KINDS.includes(alias.match);

export const liveAliases = (data, live = liveIds(data, manifest)) =>
  (data.aliases ?? []).filter(a => live.get('aliases').has(a.id));

export const ruleMatches = (rule, text) => {
  const whole = normalizePayee(text);
  const wanted = normalizePayee(rule.name);
  return Boolean(wanted) && (rule.match === 'starts' ? whole.startsWith(wanted) : whole.includes(wanted));
};

// The longest rule first; of two alike, "starts with".
const ruleOrder = (a, b) => normalizePayee(b.name).length - normalizePayee(a.name).length
  || Number(a.match !== 'starts') - Number(b.match !== 'starts') || compare(a.id, b.id);

// An exact alias comes first and is followed to its end. A text that is itself a group's name stays. Else a rule.
export function namer(data, live = liveIds(data, manifest)) {
  const all = liveAliases(data, live);
  const exact = new Map(all.filter(a => !isRule(a)).map(a => [normalizePayee(a.name), a.sameAs]));
  const named = new Set(all.map(a => normalizePayee(a.sameAs)));
  const rules = all.filter(isRule).sort(ruleOrder);
  const follow = name => {
    let current = name;
    const seen = new Set();
    while (exact.has(normalizePayee(current)) && !seen.has(normalizePayee(current))) {
      seen.add(normalizePayee(current));
      current = exact.get(normalizePayee(current));
    }
    return current;
  };
  return name => {
    const key = normalizePayee(name);
    if (exact.has(key) || named.has(key)) return follow(name);
    const rule = rules.find(one => ruleMatches(one, name));
    return rule ? follow(rule.sameAs) : name;
  };
}

// A function from a payee text to the category of its group, or null. The latest said counts.
export function groupCategories(data, live = liveIds(data, manifest)) {
  const name = namer(data, live);
  const found = new Map();
  const said = liveAliases(data, live).filter(a => a.categoryId)
    .sort((a, b) => compare(a.updatedAt, b.updatedAt) || compare(a.id, b.id));
  for (const alias of said) found.set(normalizePayee(alias.sameAs), alias.categoryId);
  return text => found.get(normalizePayee(name(text))) ?? null;
}
