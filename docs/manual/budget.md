# Budget

Press **Budget** above the list of accounts. It shows one month at a time; **‹ Previous** and **Next ›** move between months. It opens on the current month.

## What is shown
For each expense category:

| Figure | Means |
|---|---|
| Budgeted | The amount for this month, with its covers added or taken off. **Not set** means none was given; it is not the same as $0.00. |
| Carried in | What earlier months left over, only with **Carry over** ticked. |
| Spent | What was spent in this month. |
| Remaining | Budgeted plus carried in, less spent. Below zero is overspent. |

Subcategories are set in from their parent.

## Parents and subcategories
Every category, parent or subcategory, has its own budget, its own spending and its own **Carry over**. A parent's own line is for spending put directly in it, and can serve as a buffer or for incidentals.

A parent also shows a line **with subcategories**: its own line and everything under it, added column by column. The totals count every line once.

Income categories are apart and show **Expected** and **Received**.

## One line by month
Press **By month** on a category, or **By month, with subcategories** on a parent's total. It shows the twelve months of a year as a chart and a table: **Budgeted** (**Expected** for income), **Spent** (**Received**) and **Difference**. The figures are those of the Budget screen, month by month, covers included. Carried-over amounts are not counted. **‹ Previous** and **Next ›** change the year.

Press a month (in the table, or its bar) to see its entries, with **Edit** on each. **‹ Year chart** goes back to the year and **‹ Budget** to the budget.

A gap in the chart means no amount is set, or the month is still to come. **\*** marks the month not finished.

## Export and print
In **Year review**:
- **Export year (CSV)**: budgeted or expected, spent or received, and difference for each category, with totals. Money in no category is listed apart and is not in the totals, as on screen. Parent totals "with subcategories" are left out, so that a column adds up once.
- **Export by month (CSV)**: each category's own money in each month of the year, spending and income apart, with totals. Money in no category is included.

**Print**, at the top, prints what is on show: the month, the year review, the by-month table or a month's entries. Use your browser's print window to save it as a PDF. [About CSV files](register.md#export-csv).

## Setting an amount
Press **Set amount** (or **Change amount**) and choose what it is for.

- **One month only.** That month's amount. It takes the place of the yearly share for that month. The window shows what it would come to in twelve months. Empty the box to remove it, which brings the yearly share back. The box holds the amount **before covers**.
- **Every month of the year.** Type either **A month** or **A year**; the other follows. A yearly amount is divided into twelve; cents that do not divide all go in one month, January unless you choose another. Empty the boxes to remove a yearly amount.

If some months of that year have amounts of their own, they are listed, and you choose to **Keep them** (they go on taking the place of the yearly share) or **Clear them**.

A yearly amount is for its own year only; it does not continue into the next.

## Categories
**Add category** adds a category or subcategory. **Edit** renames one or marks it **Archived**. An archived category is not offered for new entries; entries already in it stay as they are. It still shows in any month where it has money, and **Show archived** lists the rest so that one can be brought back. **Transfer** cannot be used as a name.

## What counts
- Spending is the categories of your entries, by the date of each entry, plus transfer charges. A split counts each part in its own category.
- The amount of a transfer never counts.
- A refund (money in, in an expense category) reduces what was spent.
- A category you named "Transfer" in an older file, used on an ordinary entry, counts like any other.
- **Uncategorised** money is shown on its own, money out and money in apart. Money out is part of total spending; money in is part of total income.
- Money in a category that no longer exists is shown as **Missing category**, and one that was deleted but is still used is marked **Deleted**.
- Accounts of every kind count, closed ones too.

## Carry over
Tick **Carry over** on an expense category. Each month then starts with everything budgeted less everything spent, on that line alone, in all earlier months, counting from the first month that has a budget for it (for a yearly amount, January of that year). Overspending is carried as a negative amount. A later month with no budget still counts what was spent. Spending before the first budget is not carried. Without the tick, nothing carries. Income never carries. A parent's **with subcategories** line adds what each line carries.

With **Carry over** on, changing a yearly amount also changes what the earlier months of that year carry forward.

## Covering an overspent line
An overspent expense line has **Cover**. Choose any other expense category to take the money from, including a different top category. The amount starts at the shortfall. Covering is optional: a parent's total may still be in the black, and you can leave a line overspent and rebalance later.

A cover lowers what is budgeted for the source that month and raises the overspent line by the same amount, so the total budgeted does not change. The amounts you set stay as they are: the cover is kept as its own record and counted on top. Other months are not changed, though with **Carry over** what later months carry in follows. A source can give no more than it has budgeted this month, and no more than it has left; **Cannot be used** lists the others and why.

The window behind **Change amount** (**Set amount** on a line that has only a cover) lists each cover of that month, for example "-$100.00 to Fun". **Take back** removes that cover and restores both lines at once, without pressing **Set amount**. Emptying or changing an amount does not remove a cover, so a line can show below zero if you take away money it has already given.

A cover made before this version of the app is inside the month amounts already. It is listed as **already in this amount** and cannot be taken back; change the amounts instead.

If two devices each cover from the same category before syncing, both covers count. The category can then show below zero. Take one of the covers back.

## Year review
Press **Year review** to see how a year went, and **Back to months** to return. It opens on the year of the month on show, or the year before if that month is January to June; **‹ Previous** and **Next ›** change the year.

For each line, and for each parent with its subcategories:

| Figure | Means |
|---|---|
| Budgeted | The twelve months added, as they stand now, covers included. |
| Spent | The year's spending. |
| Difference | Budgeted less spent; below zero is overspent. |
| Covered by others | Money moved into this line by **Cover**. |
| Covered for others | Money taken from this line by **Cover**. |

Carry over is not counted. Income lines show **Expected**, **Received** and their difference (received less expected). Uncategorised money is shown and is not in these totals.

### Setting the next year
Under each line, **Leave as it is** is chosen at first. You can instead choose **Copy budget**, **Use actual** (what was spent or received) or **Type an amount**. Then press **Show what would change**. Nothing is written until you press **Write these**. Changing the year or going back to the months asks before dropping what you chose.

**Copy budget** keeps the way the line was set up:

- a yearly line stays yearly, with the same month taking the odd cents, and month amounts you typed go to the same months;
- a line set up month by month is copied to the same months, and months with no amount are given none.

It copies the amounts you set, without covers. A month with a cover from an earlier version of the app inside its amount is listed, and you choose: as it stands, with the cover taken out (not offered where that would be below zero), or nothing of its own (a yearly line then uses the yearly share; a month-by-month line gets no amount).

**Use actual** and **Type an amount** write a yearly amount, spread over twelve months so that they add up to it exactly.

If the new year already has amounts for a line, the list shows them. **Keep the month amounts** (chosen at first) writes over no month amount; a yearly amount you chose does replace the one there, as listed. **Replace them** leaves the year holding only what you chose, removing other month amounts and, for a month-by-month copy, the yearly amount. Each change can be undone under **Unsaved changes**.

## Saving and Undo
Budget changes are saved, merged and listed under **Unsaved changes** like entries, and each can be undone. A **Cover** shows as one line, and undoing it restores both categories. Each cleared month amount has its own line, so undoing a yearly amount does not by itself bring back the months cleared with it.
