# Setting up a budget from last year

The guide builds next year's budget from a year of your bank files, for example a 2027 budget from 2026. Open it with **Set up a budget** on the **Budget** screen. A register with no entries also offers it beside the accounts.

There are five steps. Move between them with the numbered buttons; skip any, and come back later. Nothing is written until you press a button that says what it will write. Your place and your choices are kept in this tab, also over a reload, until you close the tab, start the guide over, or change to another register.

The Import step has separate headings for choosing the year and importing its files.
Setup shows the result of a write below the buttons you used and scrolls it into view.

**Undo.** Save the register to a file first if you want to be able to undo a step. A Quick Save empties the list of unsaved changes, and with it the Undo. Transfers can also be unmarked without a saved file (step 2), so without one that step says so instead.

## 1. Import
Choose the year to learn from; it starts on the latest year with entries. Each account shows how many entries it has in that year and from which date to which. Press **Import a file** for an account, and **Back to budget setup** when you are done. **Import a bank file** can make an account that is missing as it imports ([Importing](import.md)); **Add account** adds one by hand, or offers the import from its window.

## 2. Transfers
Money moved between your own accounts shows as money out of one and into another. Marking the pair as a transfer keeps it from counting as spending or income. The same screen opens later from the accounts, with **Match transfers**, for what you import after setup.

**The cards.** Cards to **check** come first, then the **likely** ones. Each shows both sides: account, date, payee and memo as the bank wrote them, amount, and that account's balance after it, and in words why they are suggested (same amount, days apart, a description that says transfer or names the other account, a shared reference number or words, money having gone that way before). **Likely** means nothing else could fit and something besides the amount and date agrees, or a reference number that only one of them shares. A bank's name counts only as part of an account's name.

- Where more than one entry could fit, nothing is chosen: pick one under **Which go together?**. Picking an entry takes it from any other card.
- **Mark this transfer** marks one. **Mark N likely transfers** marks all the likely ones together. You are told first what a transfer cannot hold (a payee or a category), and it is left behind. No balance changes.
- **Not this pair** sets the pair aside. It is remembered on this device only, not in your file; **Said not to be a transfer** brings it back.
- **Looks like a transfer, unmatched** lists entries that say transfer, or that lost their candidate to another card, with the same choices.
- **Pick two entries by hand** marks any two with opposite amounts in two accounts, however far apart, after searching by amount, date, payee or account.
- A transfer with a charge, such as a loan payment, is for the register. Reconciled entries are not marked.

**Other half is not here.** Choose the account the money went to or came from. **This adds the missing side to that account and changes its balance**; the screen shows the balance before and after. If that account already holds the amount, you are asked to check. If its balance was typed or imported as of a later date, it may already include the money. When you import that account later, choose **Match** on the bank's row, not **Add as new**: **Add all as new** leaves such rows for you to choose. A row posted more than five days from the transfer is taken as new.

**May be counted twice.** If an entry appears beside a side you added (from a late import, or from another device), it is listed at the top. **It is the same: join them** counts the money once; **They are different** dismisses it.

**After two devices.** If both marked the same money differently, the screen lists it under **To put right**: **Unmark** restores the entries so you can mark them again.

**Taking it back.** **Marked transfers** lists them; **Unmark** brings the entries back as they were, with or without a saved file, and removes an added side. It is refused if a side is reconciled, the transfer was edited, or an import has since matched a row to it. With a saved file, Undo works too: one Undo takes back the transfers marked together; do that before undoing the import they came from.

## 3. Categories

### Bank labels

Tap a label to open its choices and **Show me**. Labels needing a choice come first, largest first within each group. The second line shows the proposed category or **Choose…**. A bank category is the label in the bank file. **Show me** lists the dates, accounts, payees, signed amounts, original labels and proposed changes. Open **Show more entries** for the rest. Counts cover the whole year. Entries with no label go to payee review. Entries with a category or split, reconciled or deleted entries, transfers, linked entries and balance adjustments stay as they are.

Choose a category under **All accounts** or open **Choose by account** for an exception. Type part of a category path to narrow the list. **New category** lets you choose a name, parent and kind. **Cancel** drops it. Check the source beside each suggestion. A choice on this device comes first, with account exceptions taking priority. Otherwise each payee gets one vote from its latest entry with one usable category under that label. If at least two thirds agree, that category is suggested. Next comes a unique name match, such as Fast Food for Dining out, if the category exists. Otherwise the choice stays blank. **Leave for now** skips the suggestion. Suggestions are worked out again from the register on each device.

One label covers purchases and refunds across accounts. The amount keeps its sign. Money into a spending category reduces spending, and money out of an income category reduces income. Check the entries marked as possible refunds or reversals. For unrelated income or spending, choose **Decide per payee** or use an account exception.

Payment and transfer labels go to transfer review. You can also choose **It's a transfer**. Open **Show me** to review the entry or send it back to payee review. Choosing transfer leaves balances alone and creates no other entry.

Press **Preview changes**, check the counts and entries, then **Confirm categories**. **Undo bank categories** reverses that group, including its new categories, while you are here and the register has had no later change. If only choices need saving, press **Save choices**.

**Remember on this device** keeps choices for this register in this browser. Spaces and capital letters in the label can differ. Punctuation matters. Saving the file does not carry these choices to another device. **Forget** removes a choice when confirmed. Undo leaves device choices separate. If saving a choice fails, retry saving the choices alone. If another tab changed them, reopen the screen and check the latest choices.

### By payee
Entries without a category are grouped by payee, largest first. Choose a category for a group, or press the suggestion on its card: what you chose for that payee last time, what you usually choose for the bank’s category, or a category with the bank’s name (see [Suggested categories](register.md#suggested-categories)). Choices on cards count towards the other cards’ suggestions before you press **Categorise**. A button such as **Dining out: 5 payees · Show me** lists every payee with that suggestion, with its total; open **Show entries** under a payee to see each entry’s date, amount, bank text and account. Nothing is written until **Apply** (payees you have already chosen for are not listed). See [Changing a suggestion in the Show me window](register.md#changing-a-suggestion-in-the-show-me-window). **Find a payee** narrows a long list. Then press **Categorise**. To give several payees or single entries one category at once, tick **Select this group** on each group you want (each tick adds that group to what is already ticked), or **Show entries** and tick some, or press **Select all shown**, then **Set category…**. It is written at once. **Select all shown** takes the payees on screen, not those behind **Show more**. Reconciled entries are left as they are. A register with no categories is offered a starter list. Undo takes categories off one entry at a time.

### A typed category that matches nothing
Text in a category box counts only when it is the name of one of your categories. Typing part of a name to search and not tapping a line in the list leaves such text. The card shows a red flag quoting it, with a list to choose a category from, **Create** (which opens the New category window) and **Clear the box**. The message above the cards counts these payees; **Show me** lists only them, also ones behind **Show more** or hidden by the search, and **Show all** brings the rest back. If you make a category with that name later, the text becomes that category and you are told.

### Money moved to another account (Transfer to…)
Some money out is not spending: a cash machine withdrawal, if you keep a register for your cash. If you do not, give it a spending category such as “Cash” as usual. For entries flagged by transfer matching, press **Transfer to…** on the card (**Transfer from…** for money in) and choose the account, or **New account…** to make one there and then (it is suggested as a Cash account, empty, opened the day before the first of these entries). The window lists every entry and what would happen to it, and nothing is written until **Mark them**:
- **Linked**: the other account already has the opposite amount within 5 days. The two become one transfer.
- **Joined**: a transfer already has this side added for you; your entry takes its place.
- **A new matching entry** is made in the other account where there is nothing to link.
- **Left alone**, with the reason: reconciled entries; an amount the other account already has that cannot be linked (reconciled, part of a paycheck, or 6 to 10 days off); money already recorded as a transfer typed by hand; paycheck entries; a payer listed as never a transfer.

A transfer is not spending, so it is in no category or budget line. One Undo takes back all of them (save a file first). The same is under **Transfer…** when entries are ticked, here, on **Payees** and in an account register.

**If you import the other account’s bank file**, now or later, a new matching entry is made before the bank’s row arrives. When you import it, the row is offered as **Match** if it is dated within 5 days: choose Match, not Add as new. A row dated further off is listed as new and would count the money twice.

### Card payments
Paying a credit card moves money to the card, so it is a transfer and has no category. Interest and fees are lines on the card’s own statement and get categories there. Money out that looks like a card payment (the bank calls it a card payment, or the payee names a card account and says payment, autopay or transfer) is offered no category, is in no **Show me** batch and is not taken by **Select all shown**. Purchases made with a card, such as “VISA DEBIT”, are not taken for payments.

- **Mark as transfer…** shows both sides, bank and card, and writes only after you confirm. It appears where one card entry of the same amount, within a few days, matches.
- Entries with no matching card entry stay listed and say so. **Import the card** goes to import. If nothing has been imported for a card account yet, the card says to import the card first.
- Entries that more than one card entry could match, and pairs you said are **Not this pair**, are left for **Transfers** (step 2).
- **Transfer to…** (above) also works here, when the card’s side is not imported.
- **This isn’t a card payment** brings back the normal category choice; **Treat as a card payment** undoes that.

The guess can be wrong or miss one, for example where the bank’s text names neither the card nor a payment.

## 4. Repeating payments
Subscriptions, bills and regular income found in your history, with how often, how much and the cost a year. If the usual gap has passed, the card shows the last payment date. Choose at least one item to enable setup. Change an amount if you like, tick the ones you want and press **Set up … repeating items**. They appear on the **Recurring** screen; nothing is entered by itself.

A charge that comes once a year shows only once in one year of history, so it is not found here.

## 5. The proposed budget
Under each category, the left figure shows last year's recorded amount and the right shows the new year's proposal. Monthly lines show the amount each month. Parent totals include their children. Spending and income totals count each line once. The new column counts only amounts to write. A dash means no new amount. Tap a name to see the months and edit the line. Press **Done** to close it. Changes stay in this tab through a reload until you write or discard the draft. A category paid in at least two thirds of the months on record, and in at least three, gets a monthly amount; others a yearly one. So rent paid in each of six months is offered monthly. You can switch, change the amount or **Leave this out**.

- Under **Scale to twelve months?**, choose Yes to scale every line and count yearly charges once, No to keep recorded amounts, or As proposed to scale monthly amounts only.
- A category where one month dominates is pointed out. If it is a yearly bill, check the amount.
- Money without a category is not in the budget; the screen says how much. Press **Categorise them** to return to Categories.
- A category that already has an amount for the new year keeps it unless you tick **Replace it**, which also removes that year's month amounts.

Press **Write the 2027 budget** (the year it is for) and confirm. Amounts can be changed afterwards on the **Budget** screen.

### Reviewing the proposal
If spending categories on a credit card show more money back than spent, check that card at the top of step 5. Open **Money in and out are reversed** to review and confirm a correction, or tick that you checked the figures for each flagged card to enable Write. Expand **Not proposed** to see the reasons.

Tap a category for **Rename**. Use **Leave this out** to skip it. To delete a category, open **Categories**. The row shows amounts already set for next year. **Remove next year's existing amount** clears that category's annual amount and month overrides for that year. Each change has its own confirmation and takes effect immediately. Save a file first to make **Undo** available in Unsaved changes. Undo each amount separately before saving again.

### Reviewing unmatched entries

**Not this pair** rules out just the proposed pairing. **Not this time** returns one unmatched entry to category review on this device. Tick several and use the button with the selected count to return them together. **Never for this payee** applies to the payee across entries. Use **Bring back** to reconsider a dismissal.

Reward credits and cashback stay out of transfer matching. A payment app transfer to a merchant can be categorised as spending. A matching entry in another account can still be reviewed.

Repeating items start on the first scheduled date from today onwards after the last occurrence seen. The guide leaves apparently stopped payments and likely reversed card purchases unticked and explains why.

In step 5, expand **Set individual amounts** and choose a category. Copy the source year's budget, enter a yearly amount and choose the month for leftover cents, or choose **By month** and fill in individual months. Select **Review amount** to check the monthly shares, resolve any questions about covers and review existing amounts. With **By month**, typed amounts replace existing amounts. **Keep** preserves the months left blank. **Write these** saves that category immediately. When writing the proposed budget later, leave the replacement box clear to keep your saved amounts.
