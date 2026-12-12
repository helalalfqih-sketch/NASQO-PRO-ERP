#!/usr/bin/env python3
"""Read-only exact-source Shard C verification. Never signs, installs or writes a device."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = Path(__file__).with_name("SHARD-C-1199-PREFLIGHT-20261212.json")
EXPECTED_SOURCE = "7bbc553463d089e9a20841448ead077b9b8c2f5a"
EXPECTED_WORKFLOW = "60f702f5cc73aad03d2817e847b7aa6fd21ac0d7"
EXPECTED_PACKAGE = "com.indexesstore.nasqo_pro_erp"
EXPECTED_SIGNER = "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197"
EXPECTED_BASELINE = "848f8ffdee210d1c0ed04793479fa11ee07cda1a1fdedb558a7bc5b530b14d46"
EXPECTED_AUDIT_ZIP = "4bb8fc4273d7598701f5d05fea1af4e80c4e9744716d2a419424ebc7c2430b33"


def sha256_bytes(contents: bytes) -> str:
    return hashlib.sha256(contents).hexdigest()


def check_manifest(m: dict) -> None:
    assert m["project"] == "NASQO-PRO-ERP"
    assert m["package"] == EXPECTED_PACKAGE
    assert m["reviewedSource"]["sha"] == EXPECTED_SOURCE
    assert m["inspectedContract"]["protectedWorkflowBlob"] == EXPECTED_WORKFLOW
    assert m["historicalBaseline"]["versionCode"] == 1199
    assert m["historicalBaseline"]["versionName"] == "1.0.199"
    assert m["historicalBaseline"]["tag"] == "android-preview-v1199"
    assert m["historicalBaseline"]["expectedSignerSha256"] == EXPECTED_SIGNER
    assert m["historicalBaseline"]["auditEvidenceZipSha256"] == EXPECTED_AUDIT_ZIP
    assert m["historicalBaseline"]["canonicalApkAsset"]["sha256"] == EXPECTED_BASELINE
    assert m["historicalBaseline"]["aliasApkAsset"]["sha256"] == EXPECTED_BASELINE
    assert m["historicalBaseline"]["aabIsNotAnApk"]["sha256"] != EXPECTED_BASELINE
    assert m["historicalBaseline"]["actualOriginalApkBytesAuditedHistoricalRun"] == 49000133317
    assert m["historicalBaseline"]["auditInternalSha256FilesVerified"] == 13
    assert m["target"]["signedUpgradesRequired"] == 1
    assert m["target"]["signedUpgradesAccepted"] == 0
    assert m["executionResults"]["attempted"] is False


def check_release_json(m: dict, release: dict) -> dict:
    """Check public release metadata; not a substitute for APK binary signatures."""
    old = m["historicalBaseline"]
    assert release["tag_name"] == old["tag"]
    assert release["prerelease"] is True and release["draft"] is False
    assets = {a["name"]: a for a in release.get("assets", [])}
    results = {}
    for kind in ("canonicalApkAsset", "aliasApkAsset"):
        expected = old[kind]
        a = assets.get(expected["name"])
        assert isinstance(a, dict), f"Release APK alias absent: {expected['name']}"
        assert a["id"] == expected["id"]
        assert a["size"] == expected["sizeBytes"]
        assert a["digest"] == "sha256:" + EXPECTED_BASELINE
        results[kind] = {"id": a["id"], "sha256": EXPECTED_BASELINE}
    aab = old["aabIsNotAnApk"]
    assert assets[aab["name"]]["id"] == aab["id"]
    assert assets[aab["name"]]["digest"] == "sha256:" + aab["sha256"]
    return results


def verify_historical_audit_archive(path: Path) -> dict:
    """Verify ZIP digest, CRC, 13 inner SHA manifests, actual aapt/apksigner reports."""
    assert sha256_bytes(path.read_bytes()) == EXPECTED_AUDIT_ZIP
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        entries = archive.namelist()
        assert "1199-package.txt" in entries and "1199-signer.txt" in entries
        sums = archive.read("EVIDENCE-SHA256SUMS").decode("utf-8")
        checked = 0
        for row in sums.splitlines():
            digest, name = row.strip().split(maxsplit=1)
            name = name.lstrip("*").removeprefix("evidence/")
            assert name in entries and sha256_bytes(archive.read(name)) == digest, name
            checked += 1
        assert checked == 13, f"expected 13 archived evidence entries, got {checked}"
        package_line = archive.read("1199-package.txt").decode("utf-8")
        signer = archive.read("1199-signer.txt").decode("utf-8")
        assert "name='com.indexesstore.nasqo_pro_erp'" in package_line
        assert "versionCode='1199'" in package_line
        assert "versionName='1.0.199'" in package_line
        assert "Verified using v2 scheme (APK Signature Scheme v2): true" in signer
        assert "Number of signers: 1" in signer
        assert "V2 Signer: certificate SHA-256 digest: " + EXPECTED_SIGNER in signer
        hash_lines = archive.read("apk-hashes.txt").decode("utf-8")
        assert EXPECTED_BASELINE in hash_lines
        return {
            "auditArtifactZipSha256": EXPECTED_AUDIT_ZIP,
            "zipCrc": "PASS",
            "innerSha256Checks": checked,
            "package": EXPECTED_PACKAGE,
            "versionCode": 1199,
            "versionName": "1.0.199",
            "signerSha256": EXPECTED_SIGNER,
            "actualApkBytesCheckedByHistoricalAuditOnly": True,
        }


def readiness_blockers(m: dict) -> list[str]:
    check_manifest(m)
    problems = []
    candidate = m.get("approvedCandidateSourceSha")
    if not isinstance(candidate, str) or not re.fullmatch(r"[0-9a-f]{40}", candidate):
        problems.append("APPROVED_IMMUTABLE_SOURCE_NOT_PROVIDED")
    apk_sha = m.get("approvedCommonSignedApkSha256")
    if not isinstance(apk_sha, str) or not re.fullmatch(r"[0-9a-f]{64}", apk_sha):
        problems.append("COMMON_SIGNED_APK_SHA256_NOT_PROVIDED")
    elif apk_sha == EXPECTED_BASELINE:
        problems.append("OLD_BASELINE_CANNOT_BE_UPGRADE_CANDIDATE")
    if not isinstance(m.get("approvedCommonSignedArtifactId"), int):
        problems.append("COMMON_SIGNED_APK_ARTIFACT_ID_NOT_PROVIDED")
    if not isinstance(m.get("approvedCandidateVersionCode"), int) or m["approvedCandidateVersionCode"] <= 1199:
        problems.append("VERSION_CODE_INCREASE_NOT_PROVEN")
    if not m.get("sourceToArtifactAttestation") or not m.get("verifiedCurrentCandidateSigningIdentity"):
        problems.append("CANDIDATE_SIGNER_AND_SOURCE_PROVENANCE_NOT_PROVEN")
    if not m.get("explicitCurrentUpgradeAuthorizationRef"):
        problems.append("EXPLICIT_EXECUTION_AUTHORIZATION_NOT_PROVEN")
    if not m.get("isolatedSyntheticDeviceAuthorization"):
        problems.append("ISOLATED_SYNTHETIC_DEVICE_AUTHORIZATION_NOT_PROVEN")
    if not m.get("inspectedContract", {}).get("ownerApprovedNonReplacingFixtureMethodRef"):
        problems.append("NONREPLACING_ACCOUNTING_FIXTURE_METHOD_NOT_APPROVED")
    if not m.get("publicationDisabled"):
        problems.append("PUBLICATION_MUST_BE_DISABLED")
    if any(m.get("safety", {}).values()):
        problems.append("UNAUTHORIZED_SIDE_EFFECT_RECORDED")
    return problems


PM_CODES = {
    "INSTALL_FAILED_UPDATE_INCOMPATIBLE": "PACKAGE_OR_SIGNING_IDENTITY_CONFLICT",
    "INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES": "SIGNING_IDENTITY_OR_PACKAGE_PARSING_CONFLICT",
    "INSTALL_PARSE_FAILED_NO_CERTIFICATES": "APK_SIGNATURE_VALIDATION_FAILED",
    "INSTALL_FAILED_VERSION_DOWNGRADE": "CANDIDATE_VERSION_NOT_INCREASING",
    "INSTALL_FAILED_INVALID_APK": "APK_PARSE_OR_CONTENT_INVALID",
    "INSTALL_FAILED_INSUFFICIENT_STORAGE": "EMULATOR_STORAGE_INSUFFICIENT",
    "INSTALL_FAILED_OLDER_SDK": "SDK_COMPATIBILITY_MISMATCH",
}


def classify_package_manager_log(raw_log: str) -> dict:
    """Classification only; never auto-retry, uninstall or clear user data."""
    match = re.search(r"\b(INSTALL_(?:FAILED|PARSE_FAILED)_[A-Z0-9_]+)\b", raw_log)
    if not match:
        return {"result": "NO_VERIFIED_INSTALL_FAILURE_CODE", "code": None,
                "classification": "UNKNOWN_OR_NOT_EXECUTED", "destructiveRecoveryAllowed": False}
    code = match.group(1)
    return {"result": "INSTALLATION_REJECTED", "code": code,
            "classification": PM_CODES.get(code, "UNCLASSIFIED_RETAIN_RAW_EVIDENCE"),
            "destructiveRecoveryAllowed": False}


def report(m: dict, release: dict | None = None, audit_zip: Path | None = None) -> dict:
    check_manifest(m)
    x = {
        "project": "NASQO-PRO-ERP", "shard": "C", "baselineVersionCode": 1199,
        "baselineVersionName": "1.0.199", "releaseTag": "android-preview-v1199",
        "sourceInspectedNotApproved": EXPECTED_SOURCE,
        "releaseMetadata": "NOT_REVERIFIED_THIS_RUN",
        "historicalEvidenceIntegrity": "NOT_REVERIFIED_THIS_RUN",
        "baselineSha256": EXPECTED_BASELINE,
        "signerSha256FromHistoricalAudit": EXPECTED_SIGNER,
        "signedUpgradeExecuted": False, "actualPackageManagerLog": None,
        "accepted": 0, "required": 1,
    }
    if release is not None:
        x["releaseAssets"] = check_release_json(m, release)
        x["releaseMetadata"] = "VERIFIED"
    if audit_zip is not None:
        x["historicalAudit"] = verify_historical_audit_archive(audit_zip)
        x["historicalEvidenceIntegrity"] = "VERIFIED"
    x["blockers"] = readiness_blockers(m)
    # Even if metadata is syntactically complete, JSON does not grant consent.
    x["decision"] = "BLOCKED" if x["blockers"] else "EXTERNAL_OWNER_AUTHORIZATION_AND_APK_BYTES_REQUIRED"
    x["noLiveSignedAcceptanceClaim"] = True
    return x


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--manifest", type=Path, default=MANIFEST)
    p.add_argument("--release-json", type=Path)
    p.add_argument("--historical-audit-zip", type=Path)
    p.add_argument("--output", type=Path)
    args = p.parse_args()
    m = json.loads(args.manifest.read_text(encoding="utf-8"))
    release = json.loads(args.release_json.read_text(encoding="utf-8")) if args.release_json else None
    output = report(m, release, args.historical_audit_zip)
    s = json.dumps(output, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(s, encoding="utf-8")
    print(s)
    if output["decision"] != "BLOCKED":
        raise SystemExit("Refused: this tool never grants signed-upgrade execution.")


if __name__ == "__main__":
    main()
