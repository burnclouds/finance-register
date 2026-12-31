# Review: data model, register and bank import (2026-12-30, working tree)

Reproductions used made-up data, run with Node (no browser). "Confirmed" means a script showed the behaviour.

## High

### 1. An entry that moved accounts is counted twice on import (confirmed)
`app/js/importing.js:219-220`
- Import into account B with a bank ID, then move the entry to A (wrong account chosen). Import A's file with the same transaction under A's own ID.
- The row is `new`, preselected `add`, with no flag. A's balance went from 100000 to 96000 for one $20.00 purchase. `duplicateBankIds` cannot report it (different account and ID).
- Same result for a transfer whose other account was edited (B to C) after B's import: C's file row is `new` / `add`.
- Cause: any ID of that kind on the record blocks the match, without checking `<field>AccountId`. The spec says an ID counts as the entry's only while the entry is on the account that reported it (`view.js` `bankIds` does this).
- Fix: apply the account check at line 220. Also change `absorb` (333-345): with the slot occupied it would match but never store the new ID, so remember it in the import note (as row IDs are) or replace the stale one and keep it as history.

## Medium

### 2. A bank ID reused in a later file drops a real transaction (confirmed; depends on the bank)
`app/js/importing.js:173-183, 278`, `app/js/bankfile.js:682-691`
- Import 2026-03-01 Gym -30.00 with ID `77`; later import 2026-04-01 Gym -30.00 with ID `77`.
- The April row is `imported` with `skip` as the only choice (a "date differs" flag shows). It cannot be added. The repeated-ID guard only works within one file.
- This follows the spec's literal rule (account + ID + cents); owner decision. Suggested: when the dates are more than 3 days apart, offer `add` with no default.

### 3. `0.00` in the unused debit/credit column holds every row (confirmed)
`app/js/bankfile.js:662`
- `Debit,Credit` = `12.00,0.00` / `0.00,500.00`: both rows held, "Both the outflow and the inflow are filled."; nothing can be imported.
- Fix: when both are filled and one parses to 0, use the other.

### 4. Import preview slows badly on a large register (confirmed timing, Node)
`app/js/importing.js:213-237, 267`
- `planImport`: 1,000 entries x 300 rows 0.08 s; 5,000 x 1,000 1.1 s; 10,000 x 3,000 6.4 s. It runs at preview, on every data change on the screen, and again inside `applyImport`.
- Likely cause (not profiled): every row scans every record, rebuilding `lineage()` for each (`repeating`), plus `records.some(gone)`.
- Fix: work out the account's live records and the repeating ones once, and index them by cents.

## Low

### 5. A debit/credit indicator column cannot be mapped (confirmed)
`app/js/bankfile.js:716-724, 655-658`
- `Amount,Credit Debit Indicator` with positive amounts: no amount column is suggested; choosing `Amount` makes every row money in (`12.00 Debit` becomes +1200). Invert only flips them all. Only the sample rows would show it.
- Fix: support an indicator column, or refuse/warn when such a column exists and all amounts are positive.

### 6. A negative value in the outflow column is still money out (confirmed code behaviour; bank format suspected)
`app/js/bankfile.js:667`
- Debit column `12.00` then a reversal `-5.00`: the reversal imports as -500 (more spending). The inflow column keeps its sign (`-3.00` gives -300).
- `-Math.abs` is right for banks that write every debit negative. Fix: decide per column: if it mixes signs, hold the negative rows or flip them.

### 7. OFX rows with `<CURRENCY>` equal to the statement currency are held (confirmed; bank behaviour suspected)
`app/js/bankfile.js:255`
- `CURDEF` USD and `<CURRENCY><CURSYM>USD`: held, "The amount is in another currency."
- Fix: hold only when `CURSYM` differs from `CURDEF`.

### 8. Held rows are not paged (suspected, not measured)
`app/js/ui/importing.js:453-461, 463-477`
- A large file with every row held (finding 3, or a wrong date format) puts one `<li>` per row on the page, rebuilt on each summary redraw. Fix: show the first 100.

## Looked at, no defect found
- Adding a transfer charge from the receiving side raises the payment: by design (`docs/manual/calculators.md:37`).
- No `innerHTML` or similar in `app/js`; text goes in as text nodes.
- Data built by add, match, match-bank, pair, convert both ways, retarget and close parses back through `kit/envelopes.parse` with no warnings.
- Redaction: 40 runs with `--repair-quotes` over a semicolon CSV with non-ASCII names, a stray-quote CSV and a QBO with an unknown tag, attribute and header value: no planted name, account/phone number, email or IBAN survived. Bank words that are part of a name survive, as the tool's checklist says.

## Not covered
No browser run; import Undo (`unsaved.js`); drafts and gateway; `kit/merge.js`, `kit/store.js` beyond the functions used here; merge/sync flows (`reimports`, `droppedAmounts`, read but not exercised); `convertPairToTransfer` edge cases; `ui/newentry`, `ui/entryform`, `ui/register` read but not exercised; budget, reconcile writes, recurring, history, calculators, setup; `test_redact.py` and the project tests were not run.
