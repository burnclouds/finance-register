# Redaction tool: `.qbo` (2026-12-30)

- `tools/redact/redact.py` accepts `.qbo` (QuickBooks Web Connect) and reads it with the OFX branch; output is `sample-NN.qbo`.
- README, help text, messages and `.gitignore` (`*.qbo`) updated; one test added with invented data.
- `python3 -B tools/redact/test_redact.py` passes. Not tried on a real `.qbo` export. Not committed, not reviewed.
