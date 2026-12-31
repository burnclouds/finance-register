// The payee screen's data and commands: every payee with its count and total, and giving texts one name and one
// category. Commands are (data, input, now) -> {ok, data} and are run by `run` of register.js, one change each.
// Entry payees are never written. Pure.

import { isBudgetTransfer } from './budgettransfer.js';
import { deleteRecord, editRecord, effectiveMark, liveIds, putRecord, setMark } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { RULE_KINDS, isRule, liveAliases, namer, ruleMatches } from './payeenames.js';
import { aliasId, balanceOnly, makeAlias, manifest, normalizePayee } from './schema.js';
import { categoryLabels, isReservedCategoryName } from './view.js';

const refused = (code, message, more) => ({ ok: false, code, message, ...more });
const spec = manifest.collections.entries;
const aliasSpec = manifest.collections.aliases;
export const MIN_RULE = 3;

const payments = (data, live) => (data.entries ?? [])
  .filter(r => live.get('entries').has(r.id) && r.type === 'entry' && !balanceOnly(r) && !isBudgetTransfer(r));
const same = (a, b) => normalizePayee(a) === normalizePayee(b);
const exactSum = records => {
  const sum = records.reduce((all, r) => all + BigInt(r.amountCents), 0n);
  return Number.isSafeInteger(Number(sum)) ? Number(sum) : null;
};

// {payees, blank}: the largest total first. A payee is {name, texts, rules, grouped, count, totalCents, categoryId,
// uncategorised, entries}. `search` looks in the name and the texts as the bank wrote them. `blank` counts the
// entries with no payee, which are not listed.
export function payeeList(data, { search = '' } = {}) {
  const live = liveIds(data, manifest);
  const name = namer(data, live);
  const labels = categoryLabels(data);
  const accounts = new Map((data.accounts ?? []).map(a => [a.id, a.name]));
  const aliases = liveAliases(data, live);
  const found = new Map();
  let blank = 0;
  for (const record of payments(data, live)) {
    const text = record.payee ?? '';
    if (!text.trim()) {
      blank += 1;
      continue;
    }
    const said = name(text);
    const key = normalizePayee(said);
    if (!found.has(key)) found.set(key, { name: said, records: [] });
    found.get(key).records.push(record);
  }
  const wanted = normalizePayee(search);
  const payees = [...found.values()].map(({ name: said, records }) => {
    const members = aliases.filter(a => same(a.sameAs, said));
    const texts = [...new Set(records.map(r => r.payee))].sort();
    records.sort((a, b) => compare(b.date, a.date) || compare(a.id, b.id));
    const categories = new Set(records.flatMap(r => (r.splits ?? []).map(s => s.categoryId)));
    return {
      name: said,
      texts,
      members: members.filter(a => !isRule(a)).map(a => a.name),
      rules: members.filter(isRule).map(a => ({ match: a.match, text: a.name })),
      grouped: members.some(a => isRule(a) || !same(a.name, said) || a.categoryId),
      categoryId: members.find(a => a.categoryId)?.categoryId ?? null,
      categories: [...categories].map(id => labels.get(id) ?? 'Missing category').sort(),
      count: records.length,
      totalCents: exactSum(records),
      uncategorised: records.filter(r => !r.splits?.length).length,
      entries: records.map(r => ({
        id: r.id, date: r.date, cents: r.amountCents, payee: r.payee, account: accounts.get(r.accountId) ?? '',
        category: r.splits?.length > 1 ? 'Split'
          : r.splits?.length ? labels.get(r.splits[0].categoryId) ?? 'Missing category' : '',
      })),
    };
  }).filter(p => !wanted || [p.name, ...p.texts].some(text => normalizePayee(text).includes(wanted)));
  const size = p => (p.totalCents === null ? Infinity : Math.abs(p.totalCents));
  payees.sort((a, b) => size(b) - size(a) || b.count - a.count || compare(a.name, b.name));
  return { payees, blank };
}

// ---------------------------------------------------------------- aliases

// Writes the alias of `fields.name`, a deleted one brought back. `fields` left undefined are taken off it.
function writeAlias(data, fields, now) {
  const id = aliasId(fields.name);
  const old = data.aliases.find(a => a.id === id);
  if (!old) return { ...data, aliases: [...data.aliases, makeAlias(fields, now)] };
  const record = putRecord(old, fields, aliasSpec, now);
  return { ...data, aliases: data.aliases.map(a => (a.id === id ? record : a)) };
}

const dropAlias = (data, id, now) => ({
  ...data, aliases: data.aliases.map(a => (a.id === id ? deleteRecord(a, aliasSpec, now) : a)),
});

// The aliases as they are to be: `texts` (each as written) and `rules` named `name`; the aliases of `wholeNames`, old
// names being given up, moved with them; `categoryId` put on all of the group.
export function named(data, { texts, rules, wholeNames, name, categoryId }, now) {
  const before = liveAliases(data);
  const old = wholeNames.map(normalizePayee);
  const group = before.filter(a => same(a.sameAs, name) || old.includes(normalizePayee(a.sameAs)));
  const chosen = categoryId || group.find(a => same(a.sameAs, name) && a.categoryId)?.categoryId
    || group.find(a => a.categoryId)?.categoryId;
  const wanted = new Map();
  const put = fields => wanted.set(aliasId(fields.name), { ...fields, sameAs: name, categoryId: chosen });
  for (const a of group) put({ name: a.name, match: a.match });
  // One record to a text. A rule covers the text it is made of, so that text does not replace it.
  for (const text of texts) if (!wanted.get(aliasId(text))?.match) put({ name: text, match: undefined });
  for (const rule of rules) put({ name: rule.text, match: rule.match });
  let next = data;
  // The name itself must lead nowhere else.
  const own = before.find(a => a.id === aliasId(name) && !isRule(a) && !same(a.sameAs, name));
  if (own && !wanted.has(own.id)) next = dropAlias(next, own.id, now);
  for (const fields of wanted.values()) {
    // With no category and nothing to rename, there is nothing to hold.
    if (!fields.match && same(fields.name, name) && !fields.categoryId
      && !next.aliases.some(a => a.id === aliasId(fields.name))) continue;
    next = writeAlias(next, fields, now);
  }
  return next;
}

// ---------------------------------------------------------------- naming and categorising

const clean = input => ({
  texts: [...new Set((input.texts ?? []).filter(t => String(t).trim()))],
  entryIds: input.entryIds ?? [],
  rules: (input.rules ?? []).filter(r => String(r.text ?? '').trim()),
  wholeNames: input.wholeNames ?? [],
  name: String(input.name ?? '').trim(),
  categoryId: input.categoryId ?? '',
});

// The mark of a reconciled entry stays: what money moved is as it was.
function withCategory(record, categoryId, now) {
  const marked = effectiveMark(record, spec, 'status') === 'reconciled';
  const next = editRecord(record, { splits: [{ categoryId, amountCents: record.amountCents, memo:
    record.splits?.[0]?.memo ?? '' }] }, spec, now);
  return marked ? setMark(next, spec, 'status', 'reconciled', now) : next;
}

// What `saveGroup` would do with this input: {ok, texts, set, change, unchanged, multi, reconciled, sharedOthers,
// kept: [texts a rule matches that stay in another group], takenFrom: [other groups that lose a text], data}.
export function planGroup(data, input, now = new Date()) {
  const { texts, entryIds, rules, wholeNames, name, categoryId } = clean(input);
  const live = liveIds(data, manifest);
  const all = payments(data, live).filter(r => r.payee?.trim() || entryIds.includes(r.id));
  const ticked = new Set(entryIds);
  const single = all.filter(r => ticked.has(r.id));
  if (!texts.length && !single.length && !rules.length) return refused('nothing', 'Tick a payee or an entry first.');
  if (rules.length && !name) return refused('invalid', 'A rule needs a name to give.');
  for (const rule of rules) {
    if (!RULE_KINDS.includes(rule.match) || normalizePayee(rule.text).length < MIN_RULE) {
      return refused('invalid', `A rule needs at least ${MIN_RULE} characters.`);
    }
  }
  if (!name && !categoryId) return refused('nothing', 'Give a name, a category, or both.');
  if (categoryId && !(data.categories ?? []).some(c => c.id === categoryId && live.get('categories').has(c.id)
    && !isReservedCategoryName(c.name))) return refused('bad-category', 'Choose a category that exists.');

  const before = namer(data, live);
  const tickedTexts = new Set(texts.map(normalizePayee));
  const singleTexts = [...new Set(single.map(r => r.payee ?? '').filter(t => t.trim()))];
  let next = data;
  if (name) {
    next = named(data, { texts: [...texts, ...singleTexts], rules, wholeNames, name, categoryId }, now);
  } else if (texts.length) {
    // A category with no new name: each payee keeps its own, and holds the category for later.
    for (const said of new Set(texts.map(before))) {
      const mine = texts.filter(t => same(before(t), said));
      next = named(next, { texts: mine, rules: [], wholeNames: [], name: said, categoryId }, now);
    }
  }
  const after = namer(next);
  const matched = all.filter(r => rules.some(rule => ruleMatches({ name: rule.text, match: rule.match }, r.payee ?? '')));
  const targets = all.filter(r => ticked.has(r.id) || tickedTexts.has(normalizePayee(r.payee ?? ''))
    || (matched.includes(r) && same(after(r.payee), name)));
  const unique = list => [...new Set(list)].sort();
  const covered = name ? unique(all.filter(r => r.payee?.trim() && same(after(r.payee), name)
    && (!same(before(r.payee), name) || targets.includes(r))).map(r => r.payee)) : unique(targets.map(r => r.payee));
  const counts = { set: 0, change: 0, unchanged: 0, multi: 0, reconciled: 0 };
  const writes = new Map();
  if (categoryId) {
    for (const record of targets) {
      const splits = record.splits ?? [];
      if (splits.length > 1) counts.multi += 1;
      else if (splits[0]?.categoryId === categoryId) counts.unchanged += 1;
      else {
        const kind = splits.length ? 'change' : 'set';
        counts[kind] += 1;
        if (effectiveMark(record, spec, 'status') === 'reconciled') counts.reconciled += 1;
        writes.set(record.id, kind);
      }
    }
  }
  const sharedTexts = new Set(singleTexts.map(normalizePayee).filter(t => !tickedTexts.has(t)));
  return {
    ok: true,
    texts: covered,
    ...counts,
    sharedOthers: name ? all.filter(r => !ticked.has(r.id) && sharedTexts.has(normalizePayee(r.payee ?? ''))).length : 0,
    kept: name ? unique(matched.filter(r => !same(after(r.payee), name)).map(r => r.payee)) : [],
    takenFrom: name ? unique(covered.map(before).filter(said => !same(said, name)
      && !wholeNames.some(one => same(one, said))
      && liveAliases(data, live).some(a => same(a.sameAs, said) && !same(a.name, said)))) : [],
    data: next,
    writes,
  };
}

// {texts, entryIds, rules: [{match, text}], wholeNames, name, categoryId, recategorise, expectChange}. Entries with no
// category get it. Those with another are changed only with `recategorise`, and only while there are `expectChange`
// of them, the number shown. Split entries are left as they are.
export function saveGroup(data, input, now) {
  const plan = planGroup(data, input, now);
  if (!plan.ok) return plan;
  const { recategorise, expectChange, categoryId } = input;
  if (recategorise && plan.change !== expectChange) {
    return refused('changed-elsewhere', 'The entries changed while you were looking. Check the count again.');
  }
  let categorised = 0;
  const entries = plan.data.entries.map(record => {
    const kind = plan.writes.get(record.id);
    if (!kind || (kind === 'change' && !recategorise)) return record;
    categorised += 1;
    return withCategory(record, categoryId, now);
  });
  return { ok: true, data: categorised ? { ...plan.data, entries } : plan.data, categorised };
}

// Takes texts and rules out of a group. A text that a remaining rule would take back is held under its own name.
// Each record is written once: the store takes no deletion and change of one record together.
export function removeFromGroup(data, { name, texts = [], rules = [] }, now) {
  const mine = liveAliases(data).filter(a => same(a.sameAs, name));
  const gone = new Set(rules.map(rule => mine.find(a => isRule(a) && same(a.name, rule.text))?.id).filter(Boolean));
  if (texts.some(text => mine.some(a => isRule(a) && a.id === aliasId(text) && !gone.has(a.id)))) {
    return refused('is-rule', 'That text is the words of a rule. Take the rule out.');
  }
  const exact = texts.map(text => mine.find(a => !isRule(a) && a.id === aliasId(text))?.id).filter(Boolean);
  // What the group would hold without all of these, to see which texts a rule would still take.
  const without = [...gone, ...exact].reduce((so, id) => dropAlias(so, id, now), data);
  const held = texts.filter(text => !same(text, name) && same(namer(without)(text), name));
  const kept = new Set(held.map(aliasId));
  let next = [...gone, ...exact].filter(id => !kept.has(id)).reduce((so, id) => dropAlias(so, id, now), data);
  for (const text of held) {
    next = writeAlias(next, { name: text, sameAs: text, match: undefined, categoryId: undefined }, now);
  }
  return next === data ? refused('nothing', 'Nothing there to take out.') : { ok: true, data: next };
}

// Every alias of the group. The entries, and their categories, stay as they are.
export function removeGroup(data, { name }, now) {
  const mine = liveAliases(data).filter(a => same(a.sameAs, name));
  if (!mine.length) return refused('not-found', 'That group is not there.');
  return { ok: true, data: mine.reduce((so, a) => dropAlias(so, a.id, now), data) };
}
