---
name: nasqo-runtime-reliability
description: Diagnose NASQO Android/WebView/React/SQLite hangs, slow actions and scalability regressions using measured root cause and exact financial equivalence.
---

# NASQO runtime reliability

Read AGENTS.md, the ERP domain contract skill, the relevant existing React or Flutter quality skill, Hybrid bridge/runtime locks and docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md. Respect #51, #52, #53 and PERF-001. Keep Web and Android implementation and evidence separate.

- Establish a repeatable failing journey, source/APK identity, device/OS/WebView or browser, dataset and expected response. Distinguish application defect, harness failure, unavailable environment and unsupported behavior.
- Measure query cost, list render size, main-thread/JS stalls, input latency, modal/IME/back lifecycle, snapshot transport bytes/time, peak memory, frame timing and startup. Profile the actual bottleneck before modifying it. Include empty, normal, large and interrupted/repeated operations; reuse existing 10K/50K/100K synthetic PERF matrix where applicable.
- Fix the measured cause. Favor existing shared components, bounded list/query/transport work, indexed reads, cancellation, deduplicated requests, clear loading/error and reliable focus/Back. Do not add arbitrary sleeps, competing screen layers, expensive decoration, or bypass financial validation. Preserve all required actions and draft data.
- Define scenario and measurable acceptance budgets before comparing. Record raw baseline/candidate samples with environment and p50/p95 where meaningful. No acceptance of a memory improvement as a latency improvement; report tradeoffs and regressions explicitly. Verify stable data snapshots, exact financial parity and no cross-workspace leakage.
- Test real browser and native Android API 30/36. A physical Profile build and authorized representative device are required for the original physical PERF-001 contract. Build success, host RSS, emulator and physical measurements are separate evidence classes. Do not infer physical success from any of the former. Use Android logs/ANR and appropriate Flutter/WebView profiling; protect private data.
- Run affected financial, navigation, offline, restart and regression tests; require independent review. If access or a mandatory measurement is missing, retain the blocker. No production changes, signing or publication outside the authorized scope.
