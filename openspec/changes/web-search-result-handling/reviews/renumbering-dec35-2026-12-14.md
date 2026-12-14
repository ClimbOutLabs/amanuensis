# Renumbering addendum (DEC-35, 2026-12-14)

Owner-directed 2026-12-14. This addendum is append-only. The historical
review records in this directory are not rewritten.

## Number mapping

| Old number                               | New number | Disposition                                                                                                                                                                                                                                                            |
| ---------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WEB-06 (Spill for the remainder)         | Deleted    | Requirement deleted entirely by DEC-35. Its canonical copy, structured preview, owner notice, retention, export, rollback, and replay claims are superseded and do not ship.                                                                                           |
| WEB-07 (Reading spilled material back)   | WEB-06     | Renumbered. Ratified text (DEC-34) retained, with the audit wording aligned to built behavior per panel HZ-02: the audit row is written at classification time naming the requested basename, and the sha256 is present in the handler log line when a read is served. |
| WEB-08 (Honest accounting and grounding) | WEB-07     | Renumbered. Deferred as before.                                                                                                                                                                                                                                        |
| WEB-09 (Untrusted web text and privacy)  | WEB-08     | Renumbered. Deferred as before.                                                                                                                                                                                                                                        |

WEB-01 through WEB-05 are unchanged by this renumbering.

## Interpretation of historical records

References to WEB-06, WEB-07, WEB-08, and WEB-09 in the pre-existing files
in this `reviews/` directory use the old numbering above. Read them through
this mapping. They are historical evidence and were not edited.

## DEC-35 acceptance of panel residuals

DEC-35 records the owner accepting the remaining panel findings from
`/tmp/panel-phase02-f` as recorded residuals. See `openspec/DECISIONS.md`
DEC-35 for the full list. HZ-01 is resolved by this renumbering in favor of
the all-spills registry-scoped read-back. HZ-02 is addressed only by
aligning the WEB-06 audit wording to the built behavior named above; the
underlying timing and content mismatch remains an accepted residual.
