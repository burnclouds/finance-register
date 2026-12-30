# Plan: Slice 4B, reconciliation

**Status:** Owner approved, 2026-12-30; simplified by the owner the same day. Built. No commits; reviews paused.

**Read:** design spec sections 3 and 4 (status marks, checkpoints); `app/js/reconcile.js`; the 4B handoff.

## Build (chequebook method)
- **Reconcile** from an account's register: enter the balance the bank shows (credit and loan: "amount owed", stored negative).
- List every entry of the account, and its side of transfers, that is not reconciled. Ticking marks `cleared`, saved at once.
- Show the bank balance, the reconciled-plus-ticked balance (from the opening balance) and the difference.
- **Done** only at a difference of zero: the ticked marks become `reconciled` and a dated statement line is recorded, in one write. The statement date is typed, today by default. With a difference, an explicit adjustment entry (amount and reason shown) or leave it. Never adjust silently.
- **Statement line:** shows in the register in date order with no amount; it affects no balance, budget or total. Its date can be changed to anything, and it can be deleted; its entries stay reconciled. It is in the unsaved list, and Undo of a new one returns the marks and the line together.
- No rules about the order of statement dates, and no later checking of entries against a saved balance.
- Editing, deleting or unticking a reconciled entry asks first. A transfer is marked per side.
- File format: `statementCheckpoints`; `endingBalanceCents` is stored because the validator requires it, never shown or checked. No schema or kit change.

## Tests
Written first: difference, sides of transfers, charges, debts, Done refused when not zero, one write, line date and delete, register order, Undo, a second device; screen tests. Named files only. `node tools/sw-version.mjs` last. Manual `docs/manual/reconcile.md`.
