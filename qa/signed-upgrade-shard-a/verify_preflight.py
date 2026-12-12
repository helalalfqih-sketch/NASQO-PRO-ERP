#!/usr/bin/env python3
"""Read-only Shard A readiness inspection. NEVER installs, signs or publishes APKs.

Metadata-only checks do not authorize a signed upgrade; explicit owner approval
and independently attested APK bytes remain separate external prerequisites.
"""
from __future__ import annotations
import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = Path(__file__).with_name("PREFLIGHT-1138-1141-20261212.json")
EXPECTED_BASES = {
    1138: ("android-v1138", 793520080, 59580601,
           "24b199bff5bb065f5f4296d06dd4958a69b51e81ed1994fa07948617ad667350"),
    1141: ("android-v1141", 795987491, 59664817,
           "79450f26a2e08424fbf109f6a4087756c1f4ec7419eafa701b4fcb8ebe33a361"),
}
EXPECTED_SIGNER = "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197"
SOURCE_SHA = "7bbc553463d089e9a20841448ead077b9b8c2f5a"
WORKFLOW_BLOB = "60f702f5cc73aad03d2817e847b7aa6fd21ac0d7"
HEX40 = re.compile(r"^[0-9a-f]{40}$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")


def validate_reference_contract(data: dict) -> None:
    """Fail on drift in the historical source and 1138/1141 release metadata."""
    assert data["packageId"] == "com.indexesstore.nasqo_pro_erp"
    assert data["expectedSignerSha256"] == EXPECTED_SIGNER
    assert data["releaseWorkflow"]["sourceSha"] == SOURCE_SHA
    assert data["releaseWorkflow"]["gitBlob"] == WORKFLOW_BLOB
    assert data["historicalAudit"]["run"] == 49000133317
    assert data["historicalAudit"]["artifactId"] == 16627651583
    assert data["historicalAudit"]["status"] == "SUCCESS"
    baselines = data["verifiedBaselines"]
    assert isinstance(baselines, list) and len(baselines) == 2
    assert {b["versionCode"] for b in baselines} == set(EXPECTED_BASES)
    for baseline in baselines:
        version = baseline["versionCode"]
        tag, aid, size, digest = EXPECTED_BASES[version]
        assert (baseline["tag"], baseline["assetId"], baseline["byteCount"], baseline["sha256"]) == (
            tag, aid, size, digest
        )
        assert baseline["assetName"] == "NASQO-PRO-ERP.apk"
        assert baseline["verifiedSignerSha256"] == EXPECTED_SIGNER
        assert baseline["historicalBytesVerifiedRun"] == 49000133317
    assert len({b["sha256"] for b in baselines}) == 2


def readiness_blockers(data: dict) -> list[str]:
    """Explain missing prerequisites WITHOUT treating input JSON as authorization."""
    validate_reference_contract(data)
    reasons: list[str] = []
    sha = data.get("approvedCandidateSourceSha")
    if not isinstance(sha, str) or not HEX40.fullmatch(sha):
        reasons.append("APPROVED_IMMUTABLE_SOURCE_MISSING")
    apk = data.get("approvedCommonSignedApkSha256")
    if not isinstance(apk, str) or not HEX64.fullmatch(apk):
        reasons.append("APPROVED_COMMON_SIGNED_APK_SHA256_MISSING")
    elif apk in {b["sha256"] for b in data["verifiedBaselines"]}:
        reasons.append("CANDIDATE_MUST_NOT_EQUAL_OLD_APK")
    if not isinstance(data.get("approvedCommonSignedApkArtifactId"), int):
        reasons.append("COMMON_SIGNED_APK_ARTIFACT_ID_MISSING")
    if not isinstance(data.get("approvedCommonSignedApkVersionCode"), int) or (
        data["approvedCommonSignedApkVersionCode"] <= max(EXPECTED_BASES)
    ):
        reasons.append("CANDIDATE_VERSION_PROGRESSION_NOT_VERIFIED")
    if data.get("candidateOutputSourceCommit") != sha or sha is None:
        reasons.append("CANDIDATE_ARTIFACT_SOURCE_BINDING_NOT_VERIFIED")
    if not data.get("verifiedCandidateApkBytes") or not data.get("candidateSignerVerified"):
        reasons.append("ACTUAL_SIGNED_APK_BYTES_AND_SIGNER_NOT_VERIFIED")
    if data.get("explicitExecutionAuthorization") is not True or not data.get("approvalReference"):
        reasons.append("EXPLICIT_OWNER_EXECUTION_AUTHORIZATION_NOT_VERIFIED")
    if not data.get("publicationDisabled") or not data.get("useIsolatedSyntheticEmulatorsOnly"):
        reasons.append("PUBLICATION_OR_DEVICE_ISOLATION_POLICY_NOT_SATISFIED")
    if data.get("syntheticDatabasePlan") != (
        "REAL_BASELINE_APP_DATA_ONLY; NO_REPLACEMENT_OR_ERASE_OF_EXISTING_WORKSPACE"
    ):
        reasons.append("NON_DESTRUCTIVE_SYNTHETIC_WORKSPACE_PLAN_NOT_VERIFIED")
    # Existing repository harness copies seeded DB over an installed baseline
    # database before 'adb install -r'. That conflicts with this shard's
    # requested no-existing-database-replacement policy; not silently waived.
    if not data.get("approvedNonReplacingFixtureMethodReference"):
        reasons.append("NON_REPLACING_FIXTURE_METHOD_OWNER_APPROVAL_MISSING")
    if any(data.get("safety", {}).get(p) for p in (
        "signedNewApk", "executedUpgrade", "uninstall", "clearData",
        "replaceExistingDatabase", "productionAccess", "publication", "merge"
    )):
        reasons.append("UNAUTHORIZED_SIDE_EFFECT_DECLARED")
    # Source approval cannot be proven by editing this manifest alone.
    # Even a no-blockers metadata result remains subject to independently
    # authenticated owner consent, real signed APK inspection and QA signoff.
    return reasons


def result(data: dict) -> dict:
    blockers = readiness_blockers(data)
    return {
        "project": "NASQO-PRO-ERP",
        "shard": "A",
        "baselineVersionCodes": [1138, 1141],
        "baselineMetadataContract": "VERIFIED",
        "sourceApplicability": SOURCE_SHA,
        "result": "BLOCKED" if blockers else "METADATA_PREFLIGHT_ONLY",
        "upgradeExecuted": False,
        "signedAcceptance": {"passed": 0, "required": 2},
        "blockers": blockers,
        "authorizationStatement": (
            "This script cannot authorize signing, installation, publication, "
            "or prove the signer without real bytes and independent owner approval."
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, default=MANIFEST)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    report = result(json.loads(args.manifest.read_text(encoding="utf-8")))
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(payload, encoding="utf-8")
    print(payload)
    # BLOCKED is the expected safety outcome, not a failed QA regression.
    if report["result"] != "BLOCKED":
        raise SystemExit("Unexpected readiness: manual independent approval mandatory.")


if __name__ == "__main__":
    main()
