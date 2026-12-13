# AUDIT-04 data/security remediation implementation plan

Baseline: `c3ff7bc71eadd335ff47048745d1e2c2b4549046` (verified PR20); global AUDIT06 reconciliation pending. Owner authorization: current IAIL V2.1 implementation request; coordination record Issue56 comment 7672243210. No merge, signing, deploy, publication or permanent closure.

## Exclusive files
- Modify whole file `server/sqliteApi.ts` only for compressed-input and temporary-upload resource boundaries.
- Create `server/restoreInput.ts` for bounded local decoding, no SQL/auth/business logic.
- Create `tests/audit04-restore-input.test.ts`, `tests/audit04-restore-http.test.ts` and `qa/audit04-remediation/**`.
- Own isolated `.github/workflows/audit04-remediation.yml` only.
- Do not change dependency locks, runtime lock, original assertions, financial posting/schema, shared UI or Native/Hybrid files. PR59 already owns backup/catalog/PDF changes; hand off exact residual patches rather than overwrite them.

## Task 1 — bounded backup decoding
1. Execute the existing production gzip expression in a disposable test using an 8 KiB output budget and a bounded 8193-byte synthetic payload. Capture expected rejection failing before correction. No large stress payload or live service.
2. Add a pure bounded decoder with explicit 256 MiB maximum output, equal to existing maximum plain chunked-upload size. Preserve raw JSON/SQL/SQLite bytes and single-layer gzip handling. Do not impose an arbitrary compression-ratio cap or normalize financial data.
3. Replace only the unbounded decode call in the existing commit route. Preserve auth, CSRF, workspace, replacement confirmation, transaction handling and final cleanup. Reject oversized expanded output with 413 and malformed gzip with 400 before parsing/database writes.
4. Verify exact bytes at cap and below, cap+1, malformed/truncated/checksum failure, empty data, concatenated gzip members, unchanged canonical SQLite on rejected HTTP restores, and no temporary-upload retention in tested paths.

## Task 2 — temporary upload lifecycle
Enforce the existing 15-minute lease at use, not only when another upload is initialized, preserving request ownership and mandatory cleanup. Add deterministic low-volume tests; no new upload formats or external endpoints.

## Task 3 — compatibility and cross-owner handoffs
Read #50/#51/#53/#56 and PR59 exact changes. Preserve ordinary-backup work, authenticated optional encryption and current unsupported-price rejection. Investigate the legacy success-code failure without weakening the assertion. Catalog, native schema, PDF and nonreplacement upgrade modifications require respective whole-file owner reconciliation; deliver exact source-bound residuals to AUDIT03/02/05/06. Do not build a second accounting engine or infer signed-upgrade acceptance from Debug tests.

## Dependency decision
A04-SEC-01 remains open unless a trusted patched parser and supply-chain change are explicitly authorized. Existing file/row/expanded-size checks do not eliminate the SheetJS advisories. No lockfile changes or exploit demonstration.

## Verification and completion
Run newly failing cases before implementation; then the bounded decoder and real HTTP/SQLite suites, original import/restore/fiscal/security/tabular tests, runtime lock and TypeScript. Retain failure/skip logs and report all denominator scopes. Immutable source manifests and SHA256 hashes accompany results. Publish a focused Draft PR only after implementation evidence exists; independent acceptance and global source reconciliation remain separate.
