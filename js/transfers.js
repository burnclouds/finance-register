// What makes two entries look like one transfer, and what a person needs to see to say so. It feeds matching.js. Pure:
// no DOM or storage.

import { effectiveMark, liveIds } from '../kit/merge.js';
import { compare } from '../kit/records.js';
import { board } from './matching.js';
import { neverTransfer } from './nottransfers.js';
import { ends, merchantPayment, possiblePair, reward } from './setup.js';
import { PAIR_DAYS, manifest, normalizePayee, possibleDoubles } from './schema.js';
import { registerView } from './view.js';

const spec = manifest.collections.entries;
const reconciled = record => effectiveMark(record, spec, 'status') === 'reconciled';
const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const textOf = r => normalizePayee(`${r.payee ?? ''} ${r.memo ?? ''}`);
const TRANSFER_WORD = /(^|[^\p{L}])(transfer|xfer|trnsfr|tfr|trf)(?![\p{L}])/u;
// Words any description or account name may hold, which tell nothing apart.
const PLAIN = new Set(('account acct bank banking card cash checking savings credit debit deposit withdrawal from with '
  + 'online mobile internet payment transfer xfer money loan funds ach web ref reference number confirmation conf '
  + 'the and for to my of').split(' '));
const words = text => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// Digits long enough to be a reference, and not a year or the last four of a card.
const references = text => new Set(words(text).filter(w => /^\p{L}{0,3}\d{5,}$/u.test(w)));
const shared = text => new Set(words(text).filter(w => w.length >= 4 && !/\d/.test(w) && !PLAIN.has(w)));
const both = (a, b) => [...a].filter(one => b.has(one));

// Whether the text names the account: its whole name, or a word of it that is not a plain one.
function names(text, name) {
  const said = ` ${words(text).join(' ')} `;
  const whole = words(normalizePayee(name));
  return whole.length > 0 && (said.includes(` ${whole.join(' ')} `)
    || whole.some(w => w.length >= 4 && !PLAIN.has(w) && said.includes(` ${w} `)));
}

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function evidence(out, into, context) {
  const days = daysApart(out.date, into.date);
  const [a, b] = [textOf(out), textOf(into)];
  const reasons = ['Same amount', days ? `${count(days, 'day')} apart` : 'Same day'];
  let score = 0;
  let clue = false;
  const add = (words_, points) => {
    reasons.push(words_);
    score += points;
    clue = true;
  };
  const transfer = [a, b].filter(text => TRANSFER_WORD.test(text)).length;
  if (transfer) add(transfer === 2 ? 'Both descriptions say transfer' : 'One description says transfer', transfer + 1);
  // A name both accounts answer to says nothing.
  const [from, to] = [context.name(out.accountId), context.name(into.accountId)];
  if (names(a, to)) add(`The money-out description names ${to}`, 5);
  if (names(b, from)) add(`The money-in description names ${from}`, 5);
  const [ref] = both(references(a), references(b));
  if (ref) add(`Same reference number ${ref}`, 10);
  const alike = both(shared(a), shared(b));
  if (alike.length) add(`Shared words: ${alike.slice(0, 4).join(', ')}`, Math.min(alike.length, 3));
  const route = context.routes.get(JSON.stringify([out.accountId, into.accountId])) ?? 0;
  if (route) add(`Money has gone this way ${count(route, 'time')} before`, Math.min(route, 3));
  const cautions = [];
  if (out.splits?.length || into.splits?.length) cautions.push('Has a category, which marking takes off');
  return { reasons, cautions, clue, ref, score: score - days / (PAIR_DAYS + 1) };
}

// {cards, loose, counts, stale, item(id), doubles, reconciledLeftOut}: see matching.js for the first four, with `a` the
// money out and `b` the money in; a card also has `reasons` and `cautions`. `item` gives an entry's side of the story.
// `year` keeps pairs with an end in it. `refused` and `dismissed` are what was said not to be a transfer.
export function transferBoard(data, { year, picks = {}, refused = [], dismissed = [] } = {}) {
  const live = liveIds(data, manifest);
  const never = neverTransfer(data);
  const all = ends(data, live).filter(r => !never(r) && !reward(r));
  const usable = all.filter(r => !reconciled(r))
    .sort((a, b) => compare(a.date, b.date) || compare(a.createdAt, b.createdAt) || compare(a.id, b.id));
  const inYear = r => year === undefined || r.date.startsWith(`${year}-`);
  const accounts = new Map(data.accounts.map(a => [a.id, a.name]));
  const routes = new Map();
  for (const r of data.entries) {
    if (r.type !== 'transfer' || !live.get('entries').has(r.id)) continue;
    const key = JSON.stringify([r.fromAccountId, r.toAccountId]);
    routes.set(key, (routes.get(key) ?? 0) + 1);
  }
  const context = { name: id => accounts.get(id) ?? '', routes };
  const ins = new Map();
  for (const r of usable) if (r.amountCents > 0) ins.set(r.amountCents, [...(ins.get(r.amountCents) ?? []), r]);
  const candidates = usable.filter(r => r.amountCents < 0).flatMap(out => (ins.get(-out.amountCents) ?? [])
    .filter(into => possiblePair(out, into) && (inYear(out) || inYear(into)))
    .map(into => ({ a: out.id, b: into.id, plain: Boolean(out.splits?.length || into.splits?.length), ...evidence(out, into, context) })));
  // A reference number that only one of the candidates of each end has settles it.
  const touching = new Map();
  for (const c of candidates) for (const id of [c.a, c.b]) touching.set(id, [...(touching.get(id) ?? []), c]);
  for (const c of candidates) {
    c.strong = c.clue && !c.plain;
    c.decisive = Boolean(c.ref) && !c.plain
      && [...touching.get(c.a), ...touching.get(c.b)].every(other => other === c || other.ref !== c.ref);
  }
  const paired = new Set(candidates.flatMap(c => [c.a, c.b]));
  // Looks like a transfer and has no candidate at all. A one-word account name is too common a word to go by.
  const looks = r => TRANSFER_WORD.test(textOf(r)) || [...accounts].some(([id, name]) => id !== r.accountId
    && words(name).length > 1 && ` ${words(textOf(r)).join(' ')} `.includes(` ${words(normalizePayee(name)).join(' ')} `));
  const lonely = usable.filter(r => !paired.has(r.id) && inYear(r) && !merchantPayment(r) && looks(r)).map(r => r.id);
  const found = board({ candidates, picks, refused: new Set(refused), dismissed: new Set(dismissed), lonely });
  for (const card of found.cards) Object.assign(card, { reasons: card.candidate.reasons, cautions: card.candidate.cautions });

  const byId = new Map(data.entries.map(r => [r.id, r]));
  // Each account's running balances are worked out once, when first asked for.
  const running = new Map();
  const balanceAfter = (accountId, id) => {
    if (!running.has(accountId)) {
      running.set(accountId, new Map((registerView(data, accountId)?.rows ?? []).map(row => [row.id, row.runningCents])));
    }
    return running.get(accountId).get(id) ?? null;
  };
  const item = id => {
    const r = byId.get(id);
    return {
      id, accountId: r.accountId, date: r.date, payee: r.payee ?? '', memo: r.memo ?? '', cents: r.amountCents,
      balanceCents: balanceAfter(r.accountId, id),
    };
  };
  const said = new Set(refused);
  const doubles = possibleDoubles(data)
    .filter(one => !said.has(JSON.stringify([one.transferId, one.entryId ?? one.otherId])));
  const reconciledLeftOut = all.filter(r => reconciled(r) && inYear(r)
    && all.some(other => possiblePair(r, other) || possiblePair(other, r))).length;
  return { ...found, item, balanceAfter, doubles, reconciledLeftOut, usable };
}
