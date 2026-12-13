# IAIL V5.5 — corrected Hybrid request reuse

Owner: AUDIT-05. Independent reviewer: /root/hybrid_independent_review. Source base: 34277463b20952aba472be98842e6a465dc838bf (PR63). Integration remains owned by AUDIT-06; current V5 reference: 80f77a95a1950ca0cdf162dc14246b59ac78e0bb.

## Existing contract and measured failure

This is an authorized read-transport reliability correction, not a financial operation or a new UI. Existing entry points are NasqoHybridBridge.invoke and resolveResponse. Every caller must pass the existing command, finite-number, forbidden-key, serialized-size and transport checks. Identical concurrent snapshot requests may share one native response only if their exact wire payload, timeout, logical options and observed revision match. A successful write acknowledgement ends the preceding read revision even on legacy hosts without snapshotUpdated events.

The immutable original independent assertions (Git blob 84f6db685d2ce3e1ccd7f806ef673201df3daf8a) fail 0/2 on PR63 while all nine owner tests pass. PR71 proposed source fixes those two tests but still fails a supplementary exact-wire identity case: two stateful serializers share their first serialized payload but emit different actual native payloads. This candidate applies the reviewed PR71 correction in the assigned production file and derives identity from the final revalidated wire envelope.

## Invariants and validation

- Existing public protocol, native command names, financial idempotency and pending-request locks, workspace distinctions, timeout values, action/request-ID binding and actionless legacy ACK support remain unchanged.
- Invalid callers cannot reuse a valid request. Successful mutation ACKs invalidate before Promise resolution; wrong-action ACKs do not release a lock or count as success.
- No native database, accounting, data migration, shared UI, original owner tests or original independent assertion has been edited.
- Unique independently executed coverage is 50: full existing suite39 (includes owner9), original independent2, supplemental boundary8 and wire-envelope1. All pass locally; independent review is scoped to immutable product blob/hash, not Android or permanent acceptance.
- TypeScript and Hybrid build pass; runtime lock verifies28 protected files. Raw local evidence is under evidence/. Earlier tsx CLI IPC errors are separately labeled and excluded from product test counts.
- CI retains the existing two workflows, all original assertions and raw benchmark generation. The original Debug build artifact is reused by two installed API30/API36 jobs. PR70 runner/tests are loaded byte-for-byte from2776bd4b1a8df5fd3ecb1e230f55e18e7600289b; original Home assertions remain unchanged. A CI run must be observed on the actual new commit before reporting its result.

## Acceptance limits

No numeric performance budget was supplied by the approved original PERF-001 registry contract. Do not invent one. Six JS loopback scenarios measure synthetic transfer, not SQLite, native memory, WebView, physical Profile or full financial database equivalence. Actual incremental loading, V5 Home timeout, account-management freeze, physical Profile and official closure remain separate workstreams. Cold/full snapshots are not claimed fixed by this change. Production remains NO-GO; no main merge, release signing, deployment, publication or registry update.

Source attribution: PR71 proposal c2d304f8d7cb0b7587821f88ac666d92d09438b5, proposed bridge blob15bcaddbfa120757cad4295431e59b090f6b1230. Additional final wire-identity correction implemented by/root and reviewed independently. Review evidence contains exact Git blob and SHA256. Conversation title is not available from the execution context and is not fabricated.
