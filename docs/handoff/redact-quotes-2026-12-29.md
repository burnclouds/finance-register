# Redaction `--repair-quotes` fix (2026-12-29)

## Changes
- `tools/redact/redact.py`: new `quoted_field` and `field_end`. A field with a stray quote keeps its raw text and is written back verbatim (`Field.stray`). Count is per chosen delimiter; note added for rows whose field count differs from the header; stray quote plus line break is refused. Help text updated.
- `tools/redact/test_redact.py`: `RepairQuotes` tests (invented data).
- `tools/redact/README.md`: "Stray quotes" section and refused-files list.

## Tests
- `python3 -B -m unittest discover -s tools/redact`: 79 passed (new tests seen failing first).
- Skipped: all other suites. No real export was opened or run by the implementer. The follow-up below is not reviewed.

## Follow-up: edge cases (owner request)
- Lone quote at a field end, and stray quote before a delimiter, are resolved by `only_reading`: tried only below a recognised header, when the standard reading fails or does not fit the header and has odd quotes; used only if exactly one reading of that physical line fits; `","` is always a field boundary. Limits: 10000 characters, 64 candidate closing quotes, 200 columns.
- Fixed (both modes): a file refused under its own delimiter was read under another (`header_cells`, `even_score`).

## Open points
- With a stray quote open, `""` at a field end is the standard reading of stray plus closing quote (`"A "b""`).
- Several or no fitting readings: standard reading plus row-count note, or refusal if the standard reading fails.
- A standard reading that fits the count is never second-guessed, even if two errors cancel out.
- No guessing in the header line, lines above it, or files without a header.
- Headerless files: the delimiter check is a heuristic. It can refuse a good file and can miss the real delimiter when stray quotes hide it.
- A footer with `""` before a delimiter can be re-read as a table row if exactly one reading fits; it is then redacted under table rules, which keep bank words.

## Next step
Review of the follow-up, then the owner reruns on their exports, with a new output folder, and checks the samples by eye. Samples made with the old `--repair-quotes` have moved or doubled quotes and should be remade.

## Review (main session, 2026-12-29)
Covers the first fix only, not the edge-case follow-up.

Diff read, 64/64 tests, 20,000 random invented cases (no surviving words, quote and line-break sequence kept). Real exports run to a temporary folder (since deleted): all 7 accepted, per-line quote and comma sequence identical. No must-fix.

## Review of the follow-up (main session, 2026-12-29)
Diff read, 79/79 tests, 20,000 random cases with a header (no surviving words, quote sequence kept). Real exports run to a temporary folder (since deleted): all 7 accepted, per-line quote and comma sequence identical. No must-fix. The owner's redacted-v2 samples (first fix) need no remake.
