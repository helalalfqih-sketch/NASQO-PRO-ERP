# AUDIT-05 V5.5 installed runtime evidence

The existing `gpt-audit05-debug-apk.yml` build job creates one Debug APK from its
immutable `GITHUB_SHA`. The added installed jobs depend on that build and verify
this run's artifact source and APK checksum before installing it on fresh API 30 and API 36 CI
emulators. API 30 retains the original WebView 83 assertion. Emulator conditions
are fixed at Pixel 5, 2048 MB and two cores to match the constrained ACC-001
failure environment; these timings must not be pooled with PR70's default
emulator allocation or called physical Profile measurements.

The POSIX runner and its seven contract tests are fetched from PR70 commit
`2776bd4b1a8df5fd3ecb1e230f55e18e7600289b` and checked against their original Git
blob identities. They are reused unchanged. `scripts/verify-android-home.ts`
remains the original assertion source (blob
`3a082d21396435081868295e14299fbf61d5f2bf`). The wrapper propagates failure and then
runs the existing `scripts/verify-android-navigation.py` without changing either
test, adding sleeps, extending timeouts or accepting hidden Home nodes.

## Evidence scope

- Actual bundled React, Android bridge and native SQLite on synthetic emulators.
- Original first-run setup, native account creation, two posted free-form sale
  and purchase documents, actual scoped Home KPIs, sale/purchase entry dialogs,
  receipt/payment/journal entry navigation and four original viewport widths.
- Actual theme save, offline process restart and exact ledger/inventory equality.
- Existing native Android Back, settings/Home resume, exit confirmation and cancel.
- Source SHA, harness SHA, source-file hashes, APK checksum and device/WebView
  identity plus raw failure diagnostics are retained even if acceptance fails.

The original tests do not cover the complete account management/reference
selection freeze journey, all financial ingress formats, the six large-data
scenarios, physical memory or physical Profile acceptance. No result from this
workflow closes PERF-001 or approves a production release. Build type is Debug;
the workflow does not use a production signing identity or publish an artifact
as a release.
