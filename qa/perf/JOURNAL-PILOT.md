# AUDIT-05 journal projection pilot

## Scope

Reference `65a58f1a3eca5431491f1ba8c9cc868cd081ba68`. The server Home reader and trial balance call `readJournalProjections` inside their existing transactions. Both previously materialized full database rows before building the projections. Keep both ordered, workspace-bound reads and all numeric columns checked by Node SQLite. Stream lines and headers and keep only the projected result and line map. This reduces transient allocations. It still requires memory proportional to the result. No migration, page truncation, calculation, posting, access, mobile, client or cache change.

Roles follow `docs/erp-governance/SKILL-ACTIVATION-MATRIX.json`. The SQL guidance applies to the two plans and the narrow projection. The Android and Dart guidance applies to launch, allocations, offline snapshot transfer and restart. React guidance applies to observable readiness, selection, DOM rows and frame gaps. Keep measurement and release decisions separate.

## Reproduce

Use a clean Node 24 checkout with the base commit available. Use a new disposable directory, no private inputs. From the candidate checkout run

```bash
set -euo pipefail
root=$PWD
out=$(mktemp -d)
base=65a58f1a3eca5431491f1ba8c9cc868cd081ba68
git worktree add --detach "$out/base" "$base"
node --test tests/journal-projection-runtime.test.mjs tests/journal-001-integrity-matrix.test.ts tests/trial-consolidation.test.mjs tests/trial-currency-rows.test.mjs
for n in 10000 50000 100000; do
  (cd "$out/base" && node "$root/qa/perf/journal-pilot.mjs" "$n") > "$out/before-$n.json"
  node qa/perf/journal-pilot.mjs "$n" > "$out/candidate-$n.json"
done
node qa/perf/compare-journal.mjs "$out" "$(git rev-parse HEAD)"
node qa/perf/reject-invalid-evidence.mjs "$out" "$(git rev-parse HEAD)"
git worktree remove "$out/base"
```

Each process creates a fresh on-disk workspace with four accounts, N synthetic posted journals and 2N ordered lines in two currencies. Check debit and credit independently per currency and compare ordered projection and trial SHA-256, table digests, total changes, integrity, foreign keys and reopen. Run the same harness for both revisions. Keep the first observation separate. The first projection includes plan collection. Report median and nearest-rank p95 for nine projection and five trial observations. With these counts p95 is the maximum. RSS is the process high-water mark through each phase, including fixture setup and any earlier phases. It cannot isolate a query's own memory.

Pilot targets set before comparison are at least 15% lower median projection at 100K with lower peak RSS, no higher median 100K trial time and no trial median regression above 10% at other sizes. These are review targets. A green data check proves equivalence for these fixtures, not the latency targets. Report adverse observations separately.

## Separate platform probes

The branch-only workflow pins the baseline and the existing Debug APK from run 49562327036. It verifies matching input trees and APK bytes before installing on fresh API 30/36 runners. It never builds an APK. Require the original offline Home acceptance first. Classify launches using Android launch state and PID reuse. Home timing includes host instrumentation and WebView connection. PSS readings are samples at Home. The Web probe uses the built client, loopback HTTP and synthetic SQLite for five sales. Confirmation requires the persisted invoice, stock and exact journal legs. Browser frame gaps measure animation callbacks. The JS bridge loopback reuses the existing six synthetic capacity workloads independently of the installed probe.

Both servers serve the same verified client bundle. Compare the same 1,001 item catalog, two 15-row pages, a unique SKU search, account and item selection and five consecutive invoice postings in separate disposable databases. The movement report shows the traded item. Record its rows separately from the catalog. The Web times include automation and round trips. Each Android launch must expose a distinct foreground document. Reset frame counters before each warm recreation. No retry of failed Home or ledger assertions.

These runners provide diagnostics only. PERF-001 remains open for the physical Profile matrix, device peak memory and frame traces, large transport reduction and independent acceptance. No external tool installation, deployment or signing belongs to the skill loader.
