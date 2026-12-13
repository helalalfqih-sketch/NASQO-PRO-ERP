# UI-FREEZE-001 installed diagnostic

This evidence branch changes only its workflow, this diagnostic directory, the reviewed QA discovery helper, and connection plumbing in the Home acceptance script. It reuses the existing Debug APK from product commit `3fa2a120ef0510836bbc577e4315c608b8a7ed16`, successful run `49121675054`, artifact `16679970790`; there is no app build in this workflow. Product files and the original Home assertions remain unchanged. The PR70 POSIX runner and its seven shell tests are imported byte for byte from `2776bd4b1a8df5fd3ecb1e230f55e18e7600289b` and checked against their original Git object IDs.

The APK SHA-256 independently recorded by both original installed jobs is `7550eb0b4c831320279c4d504a658fe426e1de1a5bf1db84e71d37c3daa18f17`. This workflow checks that digest as well as the artifact's own manifest.

Both the Home prerequisite and the account diagnostic use the same reviewed exact-socket discovery helper. It verifies the live NASQO PID and process name, the exact matching DevTools socket, and the binding before and after attachment. Discovery and attachment share one 60000 ms monotonic ceiling. Raw PID/process/socket observations and SDK labels are retained. The Home assertion body, existing URL/action deadlines, and PR70 POSIX runner are preserved; the workflow pins the reviewed Home and helper Git blobs. This addresses a reproduced SDK package-label defect without claiming that defect caused any specific historical timeout. No extra APK build is performed.

## Execution scope

Each matrix job uses a new API 30 or API 36 Google APIs emulator with Pixel 5, 2 cores, and 2048 MB RAM. The source run metadata, artifact ID/digest, embedded source SHA, bridge source checksum, and APK checksum must all agree before installation. The preserved original installed Home assertions must pass first. The fixture is then limited to that synthetic QA Home workspace; an existing installation, user device, or unknown workspace is rejected.

The diagnostic first registers USD through the existing native `saveCurrency` command if needed; the original Home fixture starts with only its default currency. It then adds cumulative sets of 0, 1, 100, 1000, and 10000 synthetic USD account cards through the existing native `importAccountCards` command. It never opens a private database or inserts SQL directly. Native readiness may create system accounts for the added currency: the test retains and reports these baseline accounts and the actual total scoped count. The real manager search exercises exactly the synthetic matching population, including an empty result and one result; unfiltered open measurements include the reported system rows. This does not claim an empty database or delete financial system records to manufacture one. No opening balances are posted. A real WebView reload obtains the authoritative new snapshot after each native fixture change.

For each count it measures three actual open/cancel repetitions, native input and search, Android Back with and without IME, header close, add/edit cancellation, delete cancellation, selected stable identity, preserved invoice draft, and focus after closing the dialog. The initial native snapshot and native responses establish the account identities. Exact authoritative account/ledger/inventory/warehouse/currency/cashbox/group projections before and after the modal actions must match. This is a projection oracle, not a whole-table SQLite oracle or full financial acceptance.

## Evidence and interpretation

Artifacts retain raw action times, three-sample nearest-rank p50/p95 summaries, WebView long tasks where supported, animation-frame intervals and dropped sample count, input-event-to-next-frame measurements, rendered row count, JavaScript heap point samples, `dumpsys` IME/memory/frame data, device properties, logs, screenshots on failure, source identities, and checksums. Native command timing includes transport and the whole command. It is not separately instrumented SQLite query latency.

The 30-second action deadline comes from the original Home assertion and is only a failure deadline. No performance budget or closure decision is invented. The result explicitly remains Debug emulator diagnostic evidence; it is not physical-device Profile evidence. Three repetitions do not establish a stable performance percentile. The test does not claim create/edit/delete posting acceptance, peak memory, a complete database oracle, or a final fix. An assertion or prerequisite failure preserves its exact phase and original nonzero status.

The UI owner remains AUDIT-02. Any suspected unbounded rendering or interaction issue must be handed off with actual collected evidence before product edits. A static source observation by itself does not establish the runtime freeze cause.

## Execution

Push this evidence branch to trigger `.github/workflows/audit05-ui-freeze-v55.yml`, or dispatch that workflow on the same branch. Run `sh qa/audit05-v55/account-freeze/run-installed.sh` only inside its fresh, source-verified CI emulator job. Local TypeScript compilation and POSIX syntax/test checks are preflight checks only; they do not constitute installed Android results.
