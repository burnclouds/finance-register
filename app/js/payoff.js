import { loanInterest, MAX_MONTHS } from './calc.js';

export function starterFund(saved, target, extra) {
  const shortfall = Math.max(0, target - saved);
  if (!Number.isSafeInteger(shortfall)) throw Error('Starter fund shortfall is too large.');
  if (!shortfall) return { shortfall, delay: 0 };
  if (!extra) return { shortfall, delay: null };
  const delay = Number((BigInt(shortfall) + BigInt(extra) - 1n) / BigInt(extra));
  return { shortfall, delay };
}

export function lostMatch(monthly, months) {
  const total = monthly * months;
  if (!Number.isSafeInteger(total)) throw Error('Total employer match is too large.');
  return total;
}

export function payoff(debts, method, extra = 0, bonuses = [], delay = 0) {
  if (delay === null) return { reason: 'Enter a monthly extra to fill the starter fund before debt payments begin.' };
  const active = debts.map((debt, index) => ({ ...debt, index }));
  const rows = [];
  const order = [];
  let interest = 0;
  let minimums = 0;
  for (const debt of active) {
    const { balance, minimum, bps, index } = debt;
    if (![balance, minimum].every(Number.isSafeInteger) || !Number.isFinite(bps) || balance <= 0 || minimum <= 0 || bps < 0) {
      return { reason: 'Check the balance, rate and minimum.', index };
    }
    if (!Number.isSafeInteger(balance + loanInterest(balance, bps))) return { reason: 'Balance with interest is too large.', index };
    if (minimum <= loanInterest(balance, bps)) {
      return { reason: 'Minimum must exceed monthly interest.', index };
    }
    minimums += minimum;
  }
  for (let month = 1; active.length; month++) {
    if (month > MAX_MONTHS) return { reason: 'Payoff takes more than 100 years.' };
    let available = minimums + (month > delay ? extra : 0);
    if (!Number.isSafeInteger(available)) return { reason: 'Monthly payments are too large.' };
    if (month > delay && method !== 'minimum') {
      for (const bonus of bonuses) if (bonus.month === month - delay) available += bonus.amount;
    }
    let charges = 0;
    let paid = 0;
    for (const debt of active) {
      const charge = loanInterest(debt.balance, debt.bps);
      charges += charge;
      debt.balance += charge;
      const payment = Math.min(debt.minimum, debt.balance);
      debt.balance -= payment;
      paid += payment;
    }
    if (method !== 'minimum') {
      active.sort((a, b) => (method === 'snowball' ? a.balance - b.balance : b.bps - a.bps)
        || a.index - b.index);
      for (const debt of active) {
        const payment = Math.min(available - paid, debt.balance);
        paid += payment;
        debt.balance -= payment;
      }
    }
    interest += charges;
    const balance = active.reduce((sum, debt) => sum + debt.balance, 0);
    if (![interest, balance, paid, available].every(Number.isSafeInteger)) {
      return { reason: 'Amounts too large to calculate safely.' };
    }
    const finished = active.filter(d => !d.balance).map(d => d.index);
    order.push(...finished);
    rows.push({ month, paid, charges, balance, finished });
    for (let i = active.length - 1; i >= 0; i--) {
      if (!active[i].balance) active.splice(i, 1);
    }
  }
  return { rows, order, interest };
}

export function payoffSeries(snowballRows, avalancheRows, opening) {
  return [snowballRows, avalancheRows].map(rows => [
    { month: 0, owed: opening },
    ...rows.map(({ month, balance }) => ({ month, owed: balance })),
  ]);
}
