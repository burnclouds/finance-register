# Redacting bank and card exports

`redact.py` turns real CSV, OFX, QFX and QBO (QuickBooks Web Connect, same format as OFX) exports into samples with the same layout and made-up values. It needs only Python 3, makes no network calls and never changes an input.

## Where the originals go

Put real exports in `private/`. The project's `.gitignore` covers `private/`, and also `*.csv`, `*.ofx`, `*.qfx`, `*.qbo` and `*.qif` anywhere. Two cautions:

- Matching is case-sensitive on Linux: a file named `EXPORT.CSV` or `X.QFX` outside `private/` is not ignored.
- The project sits inside a Nextcloud folder. Git ignoring `private/` does not stop Nextcloud syncing it. Check the Nextcloud ignore list, or keep originals outside the synced folder.

## Run

From the project folder:

```sh
python3 tools/redact/redact.py private/exports -o private/redacted
```

Give files or folders (folders are not searched below the first level). The output folder must be new or empty. Outputs are named `sample-01.csv`, `sample-02.qfx` and so on, numbered in the order given, with folders listed by name. Exit code: 0 all done, 1 a file was refused, 2 nothing was run.

Redact related files in **one run**: the same original then gets the same replacement in all of them. Each run uses a new random mapping and date shift, and neither is saved.

## Stray quotes

Some banks write unescaped quotes inside quoted CSV fields, such as `"A "b" c",1.00`. Such a file is refused unless you add `--repair-quotes`. Then a quote closes a field only before the delimiter, a line ending or the end of the file (spaces may come between); any other lone quote is part of the value and is written back exactly as the bank had it, and `""` stays `""`. One exception: in `"A "b""`, with a stray quote still open, the final `""` is read as stray quote plus closing quote.

Some lines can be read more than one way: an inch mark at the end of a field (`"Monitor 27""`), or a stray quote just before a delimiter (`"a "b", c"`). The usual reading is kept when it matches the header's field count. Otherwise, if exactly one other reading of that line matches, it is used (a quote, delimiter and quote in a row, `","`, is always taken as the edge between two fields). Lines are never joined to make one fit. If none or several match, the usual reading is kept and the row is counted in a note, or the file is refused when the usual reading fails altogether. Without a recognised header (including lines above it), nothing is guessed.

The run counts the fields with stray quotes and, when there are any, the rows that differ from the header in field count (footers and totals can be among them). Check those in the sample.

## What is kept

- A recognised CSV header row (it needs a date column and an amount or balance column). Unknown words in it are still replaced.
- OFX tag names it knows, structure, header settings, status codes, `TRNTYPE`, account type, currency codes.
- A short list of bank words in descriptions and type columns: POS, ACH, ATM, DEBIT, CREDIT, TRANSFER, CHECK, DEPOSIT, PAYMENT, FEE, INTEREST and similar (`BANK_WORDS` in the script). None are kept in name, address, city or state columns, in lines outside the CSV table, anywhere in a CSV with no recognised header, or in OFX tags other than `NAME`, `MEMO` and other free text.
- Account masks (`XXXX1234` keeps the `XXXX`).
- Punctuation, spacing, encoding, BOM, line endings, delimiter and quoting.

## What is changed

- Every other word and number, including names, cities, emails, web addresses, account, card, routing and check numbers, and transaction IDs: same length and shape.
- Amounts: new digits, same sign and layout; zero stays zero. Running balances and the OFX ledger balance are recalculated where the arithmetic checks out. If a CSV balance does not, the run says so.
- Dates: shifted by one random number of days.
- Times of day and time zones next to a date: set to noon UTC, and time zone names and bracketed offsets become constants, because daylight saving changes would give away the shift.
- Non-ASCII letters and digits become ASCII.

## Before sharing

Open every output file and read it. Look for:

- names, places, employers, account or card digits, emails, phone numbers;
- the header row and lines above or below the table;
- kept words that are part of a real name or address ("Direct Cash", "Dr").

These remain visible by design, so decide whether they matter:

- word lengths and punctuation, including the shape of emails and phone numbers;
- the number of digits in each amount, and its sign;
- gaps between dates and how often a payee repeats, which can let someone guess a common short value such as a state or area code;
- the shift can be worked out, and so every date: from one known real date, from roughly when the file was exported, or from the calendar itself (statement periods that are whole months, month-end interest, no posting on weekends or holidays). Treat real dates as not hidden;
- one to three digit groups use one substitution per run, so a number written in separate pieces ("4 4 1 7") keeps its repeat pattern;
- birth dates or expiry dates written in memos are only shifted, so the approximate age survives;
- the order and number of transactions.

## Refused files

A file refused under its own delimiter is not read under another one. The delimiter is judged by the header line or, without one, by which characters split the lines cleanly and evenly. Without a header this is a judgement: it can refuse a good file, or in unusual files miss the real delimiter, so check that the columns of such a sample look right.

A file is refused, and nothing written for it, when it cannot be read safely: an unclosed quote, text after a closing quote (without `--repair-quotes`), a field with a stray quote that runs over more than one line, unknown encoding or binary data, no column delimiter, unrecognised OFX header lines, or unsupported markup. Messages never quote the file.

## Tests

```sh
python3 -B tools/redact/test_redact.py
```

All test data is invented.
