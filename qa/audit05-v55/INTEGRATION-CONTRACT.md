# AUDIT-05 V5.5 runtime contribution

This isolated candidate began on V5 `80f77a95a1950ca0cdf162dc14246b59ac78e0bb` and now reconciles current V6 `4ba1f28759ff8934e9e8a3f1978ee45360aca1b4` as a second parent, preserving integrated Dot, AUDIT-03 and AUDIT-04 source and existing 80-row reference-account pagination. Official PR68 and the permanent defect registry are not changed. It incorporates corrected PR63 bridge behavior from `3fa2a120ef0510836bbc577e4315c608b8a7ed16` with an additional separate action identity for `getSnapshotDelta`.

## Authorized implementation

The new optional native read command is capability negotiated. Cold bootstrap and older hosts retain `getSnapshot`. A new native reader checks connection epoch, workspace, SQLite `data_version` and `total_changes()` inside the same transaction as the existing readiness and snapshot reader. An unchanged revision returns only revision metadata; no domain table snapshot is loaded or assembled. A changed, reopened or unknown revision uses the existing full snapshot reader. No schema, accounting policy or posted record is changed, and no native full snapshot cache is retained.

The client retains an exact validated snapshot JSON string and reparses it on a zero delta, protecting the cached finance data from consumer mutation. Native events/mutation-returned snapshots invalidate reuse; stale sequence/epoch and cancellation reject. Unsupported legacy hosts never receive a capability probe. Only explicit optional-command rejection allows downgrade; actual errors remain errors. Bridge coalescing is bound to action, final validated wire payload, timeout, options and mutation revision.

This is actual avoided native reads/materialization/transport on unchanged refresh. Cold and changed snapshots still materialize complete arrays. It is NOT complete initial-screen pagination or permanent PERF-001 closure. The retained JS string and parse cost are explicit memory/latency tradeoffs.

## Measurement conditions fixed before CI

Use the same synthetic SQLite database and same Linux Flutter test process for baseline/candidate, alternate measurement order, record one first read and five warm samples per variant. Pin the existing CI Node24.12.0 and Flutter3.29.3, use lockfile dependencies, and record actual source SHA and raw statements/bytes/RSS. No approved numerical latency or memory budget exists in the original registry; budget acceptance remains BLOCKED_UNDEFINED.

Six scenarios are N=10000/50000/100000 posted synthetic documents with2N journal lines andN/10 stock rows, and0%/5% unverified stock. Existing deterministic fixture provenance is recorded in the fixture source. The two initial account cards do not represent account-manager scaling. Full snapshot equality removes NO fields. The independent SQL oracle expects N*901 debit and credit minor units, exact row counts, SQLite integrity ok and zero FK errors. Canonical all-table/schema digests before/after the five timed comparisons must match exactly, and timed reads must perform zero writes.

Capture native handler plus UTF8 latency,p50,p95,read/write/control statement counts,full materialization count,request/response bytes,host RSS/HWM and sample counts. Host lifetime HWM includes fixture and oracle work; no isolated Android/WebView memory inference. App cold/warm start,first usable screen,input/search latency,frames,ANR and physical Profile remain unmeasured by this host benchmark and appear as null rather than invented values.

## Required acceptance and ownership

Keep original independent2 assertions and owner9 tests unchanged. Run original affected39 plus focused9,client delta10 and independent delta5. The original V5 mandatory11 jobs and commands and the V6 scoped source/financial job are preserved; this branch is added to existing applicability predicates and the V6 source pin identifies the independently tested combined bridge blob `531a0371af3ddd5351c36691fbb3e61ffe2d9ee5`. Original financial test bodies and assertions are unchanged. Two installed Android jobs use the SAME full Flutter build artifact with exact source/APK hashes, unchanged PR70 POSIX runner and original Home assertions. Independent source/CI review is required before coordinator integration.

AUDIT-02 retains presentation/manager ownership, AUDIT-03 financial ownership, AUDIT-04 database/restore ownership, AUDIT-06 official integration/registry ownership. This contribution changes only runtime hybrid files and new tests/workflow/evidence. Native preference timestamp idempotence, V5 Home timeout and real account-manager freeze remain independent defects until reproduced/corrected and validated on this exact candidate. No private fixtures, production writes, main merge, production signing, deployment or publication.

## Earlier exact-source evidence is retained without transfer

Published delta source `3a9fc27659193e735f4de099f4251f40e4100f02` passed 65 unique protocol tests and native correctness plus six measured SQLite scenarios in run `49122867918`. That run is not acceptance of this reconciled commit. On the current local reconciled tree the same 65 protocol and 23 scoped financial tests passed; remote mandatory, native matrix and installed Android results remain pending. The owner PR63 APK remains a distinct source and has an older unbounded reference-account list; it can establish a diagnostic baseline but cannot certify this already-paginated UI.
