# Remaining review findings: message placement, ticks, legacy keys

From the review of 808bda3 and 35427a0 (verified by reading the code).

A. (should-fix) Transfers step, app/js/ui/setup.js around line 233: feedback('matching') sits after all the match cards, so the result of marking the first of many transfers appears at the end of the list. Messages from fail() and say() in that step neither set the action nor scroll, so they can be off screen. Fix: put the result directly under the matching action buttons, and make every message from that step set the action and scroll it into view.

B. (should-fix) Bank-category panel, app/js/ui/setup.js around line 658: the panel passes the raw write, which never sets `action`, so the result appears under the bottom Categorise button and the page scrolls there. Fix: give the panel its own action key and place its message under the panel's own buttons.

C. (should-fix) Budget line amounts, app/js/ui/setup.js around lines 1006-1009: the extra draw() in writeBudget clears the "I checked this card" ticks and closes open editors. Fix: remove the extra draw, or keep the ticks and the open editor state across it. Check that a write still redraws the screen once.

D. (should-fix) Legacy keys, app/js/drafts.js (openLastImport, around line 110): the old `register:last-import:` keys are removed only when a register opens, so someone who ran the earlier build and then used Remove data keeps them. Fix: clearKept(folder) also removes any key starting with `register:last-import:`, so Remove data clears them at once.

Not in this change: a group moved to a transfer, where the message goes to the top of the step.
