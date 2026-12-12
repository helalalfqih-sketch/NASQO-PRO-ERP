# NASQO-PRO-ERP — Independent release preflight and owner authorization package

**2026-12-12 · Asia/Aden**  
**Scope:** Independent release and signed-upgrade acceptance for UPG-001..003, DATA-001/DATA-02/DATA-03 and GATE-01..06.  
**Decision:** NO-GO for production, signed upgrade acceptance currently 0/5.  
**This document is NOT authorization for signing, merging, publication, production data access, or key export.**

## 1. Source candidate and freeze decision

- Current reviewed integration PR: [#20](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/20), exact immutable reviewed checkpoint `7bbc553463d089e9a20841448ead077b9b8c2f5a`. The branch is **Draft** and is *not* a frozen final release candidate.
- Pending PR [#21](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/21) `88744745352f9cbde080c5dd753e98385235e338` and PR [#22](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/22) `4fc11d8e1f5b7e95fea306fdea46372dc855d3ae` are not integrated. Both require review before selecting a release SHA.
- Source-bound [integration acceptance 49006706532](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49006706532) succeeded **10/10** in non-signing mode. PR #21 [49007470533](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49007470533) and PR #22 [49007963171](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49007963171) have separate focused successes; their results are not final integration acceptance.
- Any modification to the final source invalidates affected acceptance evidence and requires selective revalidation. The source owner must sign off a full SHA before this package can be activated.

## 2. Historical APK references — reuse, do not download again

| versionCode | Canonical release tag | GitHub asset ID | SHA-256 |
|---|---|---:|---|
| 1138 | `android-v1138` | 793520080 | `24b199bff5bb065f5f4296d06dd4958a69b51e81ed1994fa07948617ad667350` |
| 1141 | `android-v1141` | 795987491 | `79450f26a2e08424fbf109f6a4087756c1f4ec7419eafa701b4fcb8ebe33a361` |
| 1170 | `android-preview-v1170` | 801512138 | `f242cfde445e0a2406cbeba4dde4c66340340cf0031270d25f0faa236d1aea37` |
| 1187 | `android-preview-v1187` | 802306620 | `c9a90a9ad27fd029c868c7112489d2a82d8d974ad7b9c650a9f7254b7b74ac67` |
| 1199 | `android-preview-v1199` | 802479450 | `848f8ffdee210d1c0ed04793479fa11ee07cda1a1fdedb558a7bc5b530b14d46` |

Authoritative package: `com.indexesstore.nasqo_pro_erp`. Expected signer certificate SHA-256: `649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197`.

Original byte-level verification: [49000133317](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000133317), artifact `16627651583`. Historical signed matrix [48642289825](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48642289825) passed five baselines for *an earlier SHA only*.

## 3. GATE-04 independent source-bound verdict

- Baseline source: `7bbc553463d089e9a20841448ead077b9b8c2f5a`; release workflow original Git blob SHA: `60f702f5cc73aad03d2817e847b7aa6fd21ac0d7`.
- Previous real negative shell proof [49008388817](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49008388817): 5/5 PASS.
- New independent negative and workflow-path review [49009230112](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49009230112): 10/10 PASS. Reused exact source, executed the allowlisted reject step (expected exit code 1), tested missing/skipped/failing/cancelled signed gate, complete-job-without-evidence rejection, verification-only mode and lack of direct publication commands. No production publishing operation.
- **Independent technical decision:** PASS — publication rejection controls *on this exact source*, not permission to publish.
- **Permanent registry:** must remain NOT CLOSED until the authorized registry owner reconciles original GATE-04's explicit dependency on the current clean 5/5 signed-upgrade matrix and issues the permanent decision. No blanket dependency is imposed on independent technical tests of other gates.

## 4. Pending technical requirements before requesting production signing

- Reconcile PR #21 and #22 and freeze one exact source SHA with implementation-owner approval.
- Confirm all relevant mandatory CI tests pass on that SHA: financial, full browser, Web/Server, Flutter/Android, migration, release gates and independent QA.
- Keep the current baseline manifest immutable, complete and bound to original source artifacts.
- For the final signed APK, independently validate SHA-256, `aapt` package/versionCode (must exceed **1199**), `apksigner` certificate, release alias and source SHA.
- Run the signed matrix once via the designated existing owner, using isolated synthetic data and the protected workflow. It must prove every baseline passed with `adb install -r`; never uninstall, clear data, swap DB, or count a Debug upgrade.
- Require the existing `signed-upgrade-gate` to fail closed on any missing/failing baseline, missing evidence hash, incorrect UID, signature, company or database identity, data alteration or missing post-upgrade transaction.
- Submit independent reviewer acceptance before any registry change, merge or publication.

## 5. Protected workflow and exact input set — for later authorization only

Existing file: `.github/workflows/flutter-hybrid-preview.yml` on the final approved SHA.

```yaml
signed_candidate: true
build_play_bundle: true
test_pending_purchase: true
upload_tested_release: false
publish_verified_candidate: false
inspect_play_signing_tool: false
export_play_signing_key: false
verify_existing_run: ''
store_screenshots: false
focused_crud_purchase: false
```

The test runner uses the preexisting protected signing identity internally. Do not read, reveal, copy, transfer or export keys or passwords. No publication or Google Play distribution is authorized. Validate source SHA and input values again immediately before any permitted future dispatch.

**Exact owner authorization language (NOT YET ISSUED):**

> I explicitly authorize the existing protected NASQO Android signing workflow to create and test a signed APK exclusively from source SHA **[FINAL_APPROVED_40_CHAR_COMMIT_SHA]**, in isolated synthetic Android API 36 test environments, for the five mandatory baseline versionCodes 1138, 1141, 1170, 1187 and 1199. This is one test-only signed upgrade execution, with publication and deployment disabled. It does not authorize merging, production data access, signing-key export, replacement signing credentials, or Google Play publication. The resulting APK identity, SHA-256 and five-baseline evidence must be independently reviewed.

Do not request this authorization until the source has been frozen and all available non-signing prerequisites pass.

## 6. Per-baseline acceptance contract

For **each** baseline separately: capture before-state package, cert, UID, database/schema, company/workspace identity, table canonical hashes, balances, stock and valuation, journals, protected fiscal periods, numbering and backups. After `adb install -r`, check first startup, UID and signer continuity, existing database identity, `PRAGMA integrity_check='ok'`, zero foreign-key errors, all historical data and fiscal locks preserved, and one new balanced source-linked transaction persisted after restart and usable offline. Retain raw logs, screenshots, assertions and checksums. Every required baseline must be accepted before `UPG-002`, `UPG-003` or `DATA` permanent closure.

## 7. Handoff artifacts

- [Machine-readable 12-identifier closure matrix](./FINAL-RELEASE-12-CLOSURE-MATRIX-20261212.json)
- [Immutable historical and current preflight](./CURRENT-RELEASE-PREFLIGHT-20261212.json)
- [Independent source-bound GATE-04 tests](./test_gate04_independent.py) and [preflight regression tests](./test_release_preflight.py)
- [Original integration](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/20), Blocked-13 coordinator [PR #19](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/19).

**Owners:** Main integration owner — candidate freeze and CI; designated signed-upgrade owner — one authorized five-baseline run after explicit approval; independent acceptance reviewer — evidence decision; authorized registry owner — permanent status changes. **No production signing, merge, deployment, database mutation or publication performed.**

Agent: ChatGPT GPT-6 · Conversation: UNVERIFIED · Role: Independent release and signed-upgrade acceptance · Date: 2026-12-12 Asia/Aden · Result: GATE-04 scoped technical PASS; global release NO-GO.
