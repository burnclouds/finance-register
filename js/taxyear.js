// The tax year (the calendar year) on an account's register. A view of `registerView`'s rows and the statement lines:
// nothing is stored, and every balance is the running balance the register already has.
//
// An earlier year is closed when every entry of it on this account is reconciled. Closed years leave the register; open
// ones, this year and later dates stay.

const yearOf = date => date.slice(0, 4);
const firstDay = year => `${year}-01-01`;

// The balance as `date` begins: cents, or satoshis on a Bitcoin account.
const balanceBefore = ({ account, rows }, date) => {
  const last = rows.findLast(row => row.date < date);
  if (account.type === 'bitcoin') return last ? last.runningSats : account.openingSats ?? 0;
  return last ? last.runningCents : account.openingBalanceCents;
};

// What the balance as `year` begins is called. An account opened during the year did not have one on 1 January.
export const startLabel = ({ account, rows }, year) => (account.openingDate >= firstDay(year)
  && !rows.some(row => row.date < firstDay(year))
  ? `Opening balance, ${account.openingDate}` : `Starting balance, 1 January ${year}`);

// {open, closed, start, inScope}. `open` is a Map of earlier year to the number left to reconcile; `closed` is
// [{year, startCents, endCents}]; both oldest first. `start` is the register's starting balance line, {label, cents,
// before}: it goes under the rows dated `before` or later. `inScope` says whether a year is in the register.
export function taxYears(view, lines, thisYear) {
  const left = new Map();
  const earlier = new Set();
  for (const row of view.rows) {
    const year = yearOf(row.date);
    if (year >= thisYear) continue;
    earlier.add(year);
    if (row.status !== 'reconciled' && !row.budgetTransfer) left.set(year, (left.get(year) ?? 0) + 1);
  }
  // A year holding only a statement line can still be reached.
  for (const line of lines) if (yearOf(line.statementDate) < thisYear) earlier.add(yearOf(line.statementDate));
  const open = new Map([...left].sort(([a], [b]) => a.localeCompare(b)));
  const closed = [...earlier].filter(year => !left.has(year)).sort().map(year => ({
    year,
    startCents: balanceBefore(view, firstDay(year)),
    endCents: balanceBefore(view, firstDay(Number(year) + 1)),
  }));
  // After the last closed year, at the earliest open one there: an open year older than that goes under the line.
  const last = closed.at(-1)?.year ?? '';
  const year = [...open.keys()].find(one => one > last) ?? thisYear;
  const start = { label: startLabel(view, year), cents: balanceBefore(view, firstDay(year)), before: firstDay(year) };
  return { open, closed, start, inScope: year => year >= thisYear || open.has(year) };
}
