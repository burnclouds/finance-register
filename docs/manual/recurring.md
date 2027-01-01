# Repeating entries

**Recurring** (under Accounts) holds your repeating entries and transfers. **Nothing is added by itself**: you accept each one. Until then it does not count in balances or the budget.

## How to add a repeating item

Press **Add rule**, or **Repeat** on a row in a register. **Repeat** starts at the next monthly date from today, so the entry you started from is not due again.

- **Entry** or **Transfer** (with an optional charge and charge category). A rule keeps its kind.
- **Repeats:**
  - Weekly: one or more weekdays. Weeks start on Sunday.
  - Monthly, by date: days such as `1, 15, last`.
  - Monthly, by weekday: first, second, third, fourth or last, with one or more weekdays.
  - Yearly: month-day pairs such as `04-15, 10-15`.
  - Every so many days.
- **Every** 2 means every other week, month, year or day.
- **Only in some months**: untick the months to leave out.
- **First date**: nothing before it.
- **Weekend**: keep the date, move to the Friday before, or move to the Monday after. Holidays are not considered.
- **Ends**: never, on a date (the last scheduled date), or after a number of times. Skipped ones count.

A day a month does not have falls on its last day. If two dates of one rule land on the same day, they are one item.

A rule made with **Repeat** from a split entry keeps its splits; each category and amount can be changed. Splits cannot be added or removed in this window.

## How to accept or skip what is due

**Due** holds today and anything overdue. **Upcoming** holds the next 30 days.

- **Accept** asks for the date and amount. For a split, each split amount is asked for.
- A transfer into a loan also offers **Interest or fee** and its category. Type the figure from your statement; the app does not work it out. The loan goes down by the amount less this figure. Blank means none. It applies to this payment only, not to the rule.
- A transfer into another kind of account shows **Transfer charge** only if the rule has one.
- **Skip** adds nothing.

A rule whose account is closed or whose category is gone or archived says so and cannot be accepted. You can still skip, or edit the rule.

## When the payment is already there

If you typed or imported the payment before accepting it, the item in **Due** or **Upcoming** says **Already in the register?** and shows that entry. It must be in the same account, under the same payee (names you have said are the same count, and so are names that differ only in reference or store numbers), money going the same way, and within 10 days of the date. The amounts may differ. For a rule that repeats more often than about every three weeks, the reach is shorter (3 days for a weekly one), so that last week's payment is not offered for this week. A transfer rule offers a transfer between the same two accounts; it does not offer the two separate entries a bank import makes before they are paired.

Nothing is decided for you:

- **It is this one**: nothing is added. The item stops being due on every device after syncing, and the entry is not changed, reconciled or not. One entry can stand for only one item. Where two waiting items could both be the same entry, such as two subscriptions under one payee, both show it: the one with the matching amount has first claim, and once you say which it is, the other stops showing it.
- **Accept anyway**: adds a second entry, for when it really is another payment.
- **Skip**: as usual.

What you said is listed under **Already in the register**, with **Not this one** to make the item due again. Before the next save it can also be undone in the list of unsaved changes, which makes the item due again. Deleting the entry makes the item due again too.

## Skipped or deleted

What you skipped is listed here with **Bring back**. An accepted entry that you later delete is listed here too, with what it held. One you take back with [Undo](saving.md) before saving is due again instead. An entry that you turned into a transfer is not listed, since it lives on.

A skip is not listed among unsaved changes, but the file still needs saving.

## How to change or remove a repeating item

- Changing the payee, amount, account or category affects what has not been accepted yet.
- To change the schedule, first accept or skip what is due. The new schedule applies from today (or after the last one already dealt with), or a later date you give. Giving a later date is a change even if nothing else differs, so it can be used to pause a rule. While a rule is paused, the window shows the date it resumes; empty the box to resume it now. Past dates are never created again. Upcoming dates of the old schedule are replaced. If some old upcoming dates fall before the new schedule starts (because of a later date, or because a date after them is already dealt with), they are listed and you are asked first.
- **Delete rule** keeps the entries already added.

## Two devices

If one device says an entry is the item while another accepts it, both entries stay. The merge review says the money may be counted twice, and **Already in the register** marks it; delete one of the two. An item accepted on one device and imported on another that has not synced is not noticed; check the register after such a merge.

Accepting the same one on both makes one entry. If one device accepts and another skips, the entry stays. If two devices accept with different amounts, one amount is kept and the merge review says which.

A schedule changed on one device while another accepts a date from the old schedule can give two entries close together. Check the register after such a merge.

A change of schedule cannot be undone while an unsaved entry stands for a date only the new schedule has: undo that entry first.

### Clearing overdue dates

On a due item choose **Skip overdue for this rule** or use **Skip overdue for all rules** above the list. Check the count before confirming. Today and later dates stay scheduled. Use **Undo overdue skips** on this screen to restore the last group before leaving. **Delete rule** asks before removing the schedule and keeps existing entries.

An imported entry with the same account, date, payee and signed amount covers one occurrence. Review less certain matches before accepting. Nothing posts automatically.
