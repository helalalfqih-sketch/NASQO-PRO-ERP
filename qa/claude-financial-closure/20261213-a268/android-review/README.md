# Installed Android evidence reconciliation — read-only

Reviewer: `/root/android_evidence`, ChatGPT. Repository:
`helalalfqih-sketch/NASQO-PRO-ERP`.
Parent integration baseline: `4ba1f28759ff8934e9e8a3f1978ee45360aca1b4`.
No product source, workflow, registry, or remote branch was changed by this reviewer.
This is evidence inspection, not a qualified accounting acceptance or closure.

## Exact source and platform distinctions

| Evidence | Source identity | Observed result | Scope |
| --- | --- | --- | --- |
| PR69 installed run [49118353735](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49118353735) | Product `80f77a95a1950ca0cdf162dc14246b59ac78e0bb`; QA `e75748abaa03e210c2d916a1bd7e8f57c067c5a9` | API30 FAIL; API36 FAIL | Actual native invalid-input/SQLite acceptance, incomplete |
| PR69 Web recheck [49118513089](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49118513089) | Same product; QA `a0a38bedae3e7880b6ca52317e4fa635a4f2558b` | 79/79 ACC-001 + 8/8 raw-token cases; runtime/Hybrid build pass | Scoped Web evidence, not full ingress closure |
| PR70 recovery [49119591623](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49119591623) | Product `34277463b20952aba472be98842e6a465dc838bf`; QA `2776bd4b1a8df5fd3ecb1e230f55e18e7600289b` | API30 and API36 Home PASS | Corrected POSIX runner, Home/debug only |
| PR71 handoff [49120436311](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49120436311) | QA `c2d304f8d7cb0b7587821f88ac666d92d09438b5`; temporary proposal blob `15bcaddbfa120757cad4295431e59b090f6b1230` | Independent 0/2 before → 2/2 after; original 39/39 PASS | Proposal tested in temporary checkout; do not import old proposal blindly |
| Corrected PR63 [49121675013](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49121675013) | Product `3fa2a120ef0510836bbc577e4315c608b8a7ed16` | Runtime job SUCCESS | Corrected proposal plus final serialized-wire identity case; unique protocol total reported 50/50 |
| Corrected PR63 [49121675054](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49121675054) | Same `3fa2a12` product | APK and installed API30/API36 Home jobs SUCCESS | Home/navigation/offline debug, not original ACC-001 financial matrix |
| PR74 replay [49122680862](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49122680862) | QA `a78ab299f20fb7ba3a608fa9df7dad2c0e2bc29f`; proposed database blob `29f78a3301a8551d771b0f6122b8975c61e721a5` | Host 2/3 before → 3/3 after + 51/51 original PASS; APK FAIL; installed matrix SKIPPED | Owner-bound unintegrated preference replay fix |

The latest parent baseline bridge blob `6c63c2d3583a7ac90015222303e5227cf2f3f955`
matches the corrected PR63 contribution. Its native database blob remains
`63f5757d42a9af7a5f623c386458e8f6d33606f0`; PR74's proposed guard is not present there.
Do not count results from these distinct sources as one integrated passing matrix.

## Actual raw artifact/SQLite inspection

The existing locally downloaded API30 archive was reused (no new binary download was
performed in this review). SHA256 was recomputed and matched the live GitHub artifact
[16678810169](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49118353735/artifacts/16678810169):
`97ce7baec95d10e6bc57195ebdbc4f7b5a273f5da154654467dc1f68c8512293`.
ZIP CRC and all 17 internal checksum entries pass.

`inspect_api30.py` opens temporary copies of the archive's two synthetic databases in
SQLite read-only/query-only mode, checks the fixture identity and exact source,
checks every user table's typed canonical records, and records hashes without copying
databases into this repository. Actual execution exit code: **0**.
Full result: `api30-canonical-inspection.json`.

- Both databases: `PRAGMA integrity_check = ok`, no foreign-key errors.
- 27 user tables; **26 identical** as typed canonical records.
- The only changed table is `erp_state`, only row `hybridUiPreferences`.
- `payloadJson` is byte-identical, SHA256
  `1018977234c1e14ba158911c4de1d12be7ff13deaf7b300add6888ad4edd5908`.
- Only `updatedAt` changed:
  `2026-12-13T14:04:50.379150Z` →
  `2026-12-13T14:05:29.487606Z`.
- This API30 capture failed before its 20 negative financial requests. Therefore this
  mutation cannot be attributed to those requests.
- API30's positive account/currency/document controls exist; the recorded failure
  remains a 30-second `dashboard-screen` visibility timeout after restart.
- Post-restart logcat has repeated skipped-frame records. It does not establish the
  exact startup/hydration root cause.

API36 raw job log independently confirms `NOT_ACCEPTED: Protected rows changed:
erp_state`. The precise API36 row difference is attributed to the existing
[non-implementing artifact review](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/69#issuecomment-7673771984):
same `hybridUiPreferences` row, identical payload, `updatedAt`
`14:05:16.699517Z` → `14:05:51.404711Z`, all 20 correlated rejections passed,
durable comparator failed before final restart/rendered FX checks.
This reviewer did **not** independently download/open the API36 ZIP.
The full comparator must remain intact; do not exclude `erp_state`.

The older PR70 API30 Home ZIP was also rehashed and CRC checked locally:
`25b42045795f2c8ea1d80e31a8478c3b7619c9e81b452d6d4f0ae3da1bf641df`.
Its result reports WebView 83.0.4103.106, offline Home and widths 320/360/412/768;
this does not repair or replace PR69 financial failures.

## PR74 — preserve existing owner work

The unconditional `saveUiPreferences` INSERT OR REPLACE writes a new timestamp even
for identical payload. [PR74](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/74)
already provides an exact-source transaction guard and regression. Do not create a
parallel implementation. Its source integration still requires AUDIT-04/05 writer
review and AUDIT-06 coordination.

Actual log `job-151107651529.log` shows the staged APK failed while resolving
Kotlin 1.9.24 artifacts: Maven returned HTTP **429 Too Many Requests**. Flutter's
automatic retry failed identically. This is a dependency download/build prerequisite
failure; it is not a failing installed financial assertion.
The dependent installed job is **SKIPPED**, and no patched APK acceptance is claimed.
Native host job `151107332191` passed; artifact
[16678994785](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49122680862/artifacts/16678994785)
has GitHub digest `4c99cb15e122f298b359d520e0e13d415a9654cd97df2026a97c9bf79fb7765d`.
That digest is retrieved metadata, not an independently recomputed download here.

## Local execution availability

`flutter`, `dart`, `adb`, `emulator`, and `sdkmanager` were not available on PATH
or in the searched /opt, /workspace, /usr/local, /home/agent tool locations.
Java is at /usr/bin/java. No credentials were read and no SDK/device was installed or
allocated. Flutter host/native and local installed Android tests are **BLOCKED** by
missing toolchains here. Existing GitHub CI remains a verified external execution
route; the parent must decide scoped authorized follow-up.

## Durable evidence and remaining acceptance

`github-evidence.json` preserves live PR metadata, discussions, run jobs, artifact
digests, source references and runtime probe. `raw/job-*.log` preserves the actual
11 downloaded GitHub job log texts, including original failures, distinct successful
Home runs, PR71 temporary test, and PR74 native success/APK download failure.

Official installed financial acceptance remains **0/2** on the inspected original
PR69 source. No integrated candidate financial emulator rerun was executed by this
reviewer. Owners: AUDIT-05 startup/hydration; AUDIT-04/05 native persistence guard;
AUDIT-03 all-ingress financial coverage; AUDIT-06 source reconciliation and independent
full-contract acceptance. No official closure is asserted.

