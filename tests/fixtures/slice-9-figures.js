// What a register shows, as plain values: the same questions put to the version 1 code that made the fixtures and to
// the code under test. Takes the modules, so that either can be asked.

const months = ['2025-12', ...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`),
  '2027-01', '2027-02', '2027-03'];

const lineOf = line => line && [line.budgetedCents === undefined ? 'too large' : line.budgetedCents, line.carriedCents,
  line.spentCents, line.remainingCents];

export function figuresOf(data, { budget, schema, merge }) {
  const byMonth = {};
  for (const month of months) {
    const all = budget.budgetView(data, month, { showArchived: true });
    const shown = budget.budgetView(data, month);
    const rows = view => [...view.expense.rows, ...view.income.rows];
    byMonth[month] = {
      lines: Object.fromEntries(rows(all).map(r => [r.id, [r.source, ...lineOf(r.line), ...(lineOf(r.total) ?? [])]])),
      shown: rows(shown).map(r => r.id),
      totals: [lineOf(all.expense.totals), lineOf(all.income.totals), all.uncategorised],
    };
  }
  const byYear = {};
  for (const year of [2025, 2026, 2027]) {
    const review = budget.yearReview(data, year);
    const rows = [...review.expense.rows, ...review.income.rows];
    const columns = l => l && [l.budgetedCents === undefined ? 'too large' : l.budgetedCents, l.spentCents,
      l.differenceCents, l.coveredByCents, l.coveredForCents];
    byYear[year] = {
      lines: Object.fromEntries(rows.map(r => [r.id, [columns(r.line), columns(r.total) ?? null]])),
      totals: [columns(review.expense.totals), columns(review.income.totals), review.uncategorised],
    };
  }
  const spec = schema.manifest.collections.entries;
  const live = merge.liveIds(data, schema.manifest);
  return {
    months: byMonth,
    years: byYear,
    balances: Object.fromEntries(data.accounts.map(a => [a.id, schema.accountBalanceCents(data, a.id)])),
    marks: Object.fromEntries(data.entries.filter(r => live.get('entries').has(r.id)).map(r => [r.id,
      (r.type === 'transfer' ? ['from', 'to'] : ['status']).map(group => merge.effectiveMark(r, spec, group))])),
    // The lists of version 4 are left out: the figures made before it do not name them.
    live: Object.fromEntries([...live].filter(([name]) => !['paychecks', 'notTransfers', 'employers', 'yearLimits'].includes(name))
      .map(([name, ids]) => [name, [...ids].sort()])),
  };
}
