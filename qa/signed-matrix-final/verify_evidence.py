#!/usr/bin/env python3
"""Independent, read-only five-baseline evidence verifier.

Reads current public release metadata plus pinned QA archives. It NEVER signs,
dispatches, installs, connects to an emulator, alters SQLite, or publishes.
A successful QA run confirms the evidence and an accurately BLOCKED decision;
it does not mean current signed-upgrade acceptance.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MATRIX = Path(__file__).with_name("FIVE-BASELINE-INDEPENDENT-DECISIONS-20261212.json")
PACKAGE = "com.indexesstore.nasqo_pro_erp"
SIGNER = "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197"
SOURCE = "7bbc553463d089e9a20841448ead077b9b8c2f5a"
QA_ARTIFACT_FILES = {
    "HISTORICAL_FIVE_APK_IDENTITY": "historical-five-apk-identity.zip",
    "SHARD_A_READ_ONLY_PREFLIGHT": "shard-a-readonly.zip",
    "SHARD_B_READ_ONLY_PREFLIGHT": "shard-b-readonly.zip",
    "SHARD_C_READ_ONLY_PREFLIGHT": "shard-c-readonly.zip",
    "CURRENT_CANDIDATE_UNSIGNED_PREFLIGHT": "candidate-unsigned-preflight.zip",
}
MANIFEST_NAMES = ("SHA256SUMS", "EVIDENCE-SHA256SUMS")
EXPECTED_CODES = (1138, 1141, 1170, 1187, 1199)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf8"))


def verify_zip(path: Path, expected_sha: str, expected_count: int) -> tuple[dict, dict]:
    assert path.is_file(), f"Missing requested original ZIP archive: {path.name}"
    actual_sha = digest(path.read_bytes())
    assert actual_sha == expected_sha, f"Archive SHA256 mismatch: {path.name}: {actual_sha}"
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None, f"ZIP CRC mismatch: {path.name}"
        names = z.namelist()
        assert len(names) == len(set(names)), "Duplicate archive entry (ambiguous)"
        assert all(not n.startswith("/") and ".." not in Path(n).parts for n in names), "Unsafe ZIP member"
        manifest = next((m for m in MANIFEST_NAMES if m in names), None)
        assert manifest is not None, f"Missing internal SHA256 manifest: {path.name}"
        verified = []
        for line in z.read(manifest).decode("utf8").strip().splitlines():
            assert re.fullmatch(r"[0-9a-f]{64}\s+\*?\S+", line), f"Bad internal SHA256 row: {line}"
            sha, relative = line.split(maxsplit=1)
            name = Path(relative.lstrip("*")).name
            assert name in names, f"Referenced evidence missing inside ZIP: {name}"
            assert digest(z.read(name)) == sha, f"Internal evidence hash mismatch: {name}"
            assert name not in verified, f"Duplicate evidence SHA entry: {name}"
            verified.append(name)
        assert len(verified) == expected_count, (
            f"Expected {expected_count} hashed evidence files, actual {len(verified)}"
        )
        contents = {name: z.read(name) for name in names}
    return {
        "file": path.name, "zipSha256": actual_sha,
        "crc": "PASS", "verifiedInternalSha256": len(verified),
        "internalManifest": manifest
    }, contents


def verify_matrix_source_contract(m: dict) -> None:
    assert m["reviewedApplicationSourceSha"] == SOURCE
    assert m["expectedPackage"] == PACKAGE
    assert m["historicalSignerCertificateSha256"] == SIGNER
    assert m["originalContracts"]["releaseWorkflowGitBlob"] == "60f702f5cc73aad03d2817e847b7aa6fd21ac0d7"
    assert m["originalContracts"]["upgradeHarnessGitBlob"] == "6bc6ebe5cbe17bc03da4111311cb72dbeec5af3a"
    assert m["originalContracts"]["originalRequiredBaselineCodes"] == list(EXPECTED_CODES)
    assert m["originalContracts"]["preventPublication"] is True
    assert m["originalContracts"]["preserveOriginalInstalledDatabase"] is True
    assert m["existingHarnessIssue"]["blocksCurrentNoDatabaseReplacementContract"] is True
    workflow = (ROOT / ".github/workflows/flutter-hybrid-preview.yml").read_text(encoding="utf8")
    assert "  signed-upgrade-gate:" in workflow
    assert "  reject-legacy-publication:" in workflow
    assert "validate_matrix_gate_summary(" in workflow
    harness = (ROOT / "scripts/verify-android-release-upgrade.sh").read_text(encoding="utf8")
    assert 'adb shell cp /data/local/tmp/nasqo-pre-upgrade.db "$DB_PATH"' in harness
    assert "adb install -r release-output/NASQO-PRO-ERP.apk" in harness
    assert (ROOT / "scripts/release_gate_contract.py").is_file()
    assert (ROOT / "scripts/release_gates.py").is_file()


def verify_baseline_contract(m: dict, archive: dict, releases: dict) -> list[dict]:
    assert [row["versionCode"] for row in m["baselineDecisions"]] == list(EXPECTED_CODES)
    assert len({row["releaseApkSha256"] for row in m["baselineDecisions"]}) == 5
    results = []
    for row in m["baselineDecisions"]:
        v = row["versionCode"]
        tag = row["releaseTag"]
        apk_file = row["releaseApkFile"]
        asset_id = row["releaseApkAssetId"]
        apk_sha = row["releaseApkSha256"]
        assert row["historicalCertificateSha256"] == SIGNER
        assert not row["upgradeAttempted"] and not row["sourceMatchedToCandidate"]
        assert row["independentDecision"] == "NOT_ACCEPTED_MISSING_CURRENT_SIGNED_UPGRADE_EVIDENCE"
        assert row["currentSignedCandidateApkSha256"] is None
        assert row["actualInstallLogArtifact"] is None
        assert row["beforeStateEvidence"] is None and row["afterStateEvidence"] is None
        assert row["requiredCaseSkipped"] is False
        assert row["checks"] and all(x == "NOT_VERIFIED_FOR_CURRENT_SIGNED_CANDIDATE"
                                     for x in row["checks"].values())
        release = releases.get(tag)
        assert release is not None and release["tag_name"] == tag and not release["draft"]
        assets = [a for a in release["assets"] if a["name"] == apk_file]
        assert len(assets) == 1, f"Must select exact original published asset {v}"
        a = assets[0]
        assert a["id"] == asset_id and a["size"] == row["releaseApkBytes"]
        assert a["digest"] == "sha256:" + apk_sha
        package_line = archive[f"{v}-package.txt"].decode("utf8")
        signer_line = archive[f"{v}-signer.txt"].decode("utf8")
        assert f"name='{PACKAGE}' versionCode='{v}'" in package_line
        assert "Verified using v2 scheme (APK Signature Scheme v2): true" in signer_line
        assert "Number of signers: 1" in signer_line
        assert "V2 Signer: certificate SHA-256 digest: " + SIGNER in signer_line
        assert apk_sha in archive["apk-hashes.txt"].decode("utf8")
        results.append({
            "versionCode": v, "tag": tag, "apkAssetId": asset_id,
            "historicalApkSha256": apk_sha,
            "historicalBinaryCertificate": "VERIFIED_FROM_PINNED_HISTORICAL_AUDIT",
            "currentSignedCandidateInstall": "NOT_EXECUTED",
            "independentSignedDecision": "NOT_ACCEPTED"
        })
    assert [row["shard"] for row in m["baselineDecisions"]] == ["A","A","B","B","C"]
    return results


def verify_original_shard_findings(contents: dict) -> dict:
    a = json.loads(contents["SHARD_A_READ_ONLY_PREFLIGHT"]["readiness.json"])
    b = json.loads(contents["SHARD_B_READ_ONLY_PREFLIGHT"]["readiness.json"])
    c = json.loads(contents["SHARD_C_READ_ONLY_PREFLIGHT"]["readiness.json"])
    approved = json.loads(contents["CURRENT_CANDIDATE_UNSIGNED_PREFLIGHT"]["status.json"])
    assert a["result"] == "BLOCKED"
    assert a["signedAcceptance"] == {"passed": 0, "required": 2}
    assert a["upgradeExecuted"] is False
    assert a["baselineVersionCodes"] == [1138,1141]
    assert b["signedMatrix"] == "BLOCKED" and b["accepted"] == 0 and b["required"] == 2
    assert b["baselines"] == [1170,1187]
    assert c["decision"] == "BLOCKED" and not c["signedUpgradeExecuted"]
    assert c["accepted"] == 0 and c["required"] == 1 and c["baselineVersionCode"] == 1199
    assert c["actualPackageManagerLog"] is None
    assert approved["status"] == "BLOCKED" and not approved["eligible"]
    assert approved["currentSignedUpgradePass"] == 0
    assert approved["approvedSourceSha"] is None and approved["currentSignedApkSha256"] is None
    assert approved["signingWorkflowDispatched"] is False
    assert approved["publication"] is False
    nested = contents["SHARD_C_READ_ONLY_PREFLIGHT"]["historical-49000133317.zip"]
    assert digest(nested) == "4bb8fc4273d7598701f5d05fea1af4e80c4e9744716d2a419424ebc7c2430b33"
    assert "UNSAFE_DB_REPLACEMENT_TEST_HARNESS" in b["blockers"]
    return {"A":"BLOCKED_0_OF_2", "B":"BLOCKED_0_OF_2",
            "C":"BLOCKED_0_OF_1", "CANDIDATE_PREFLIGHT":"BLOCKED_NO_SIGNING"}


def verify_no_current_common_signed_candidate(m: dict, live_artifacts: dict) -> dict:
    relevant = [a for a in live_artifacts.get("artifacts", [])
                if a["name"] == "nasqo-signed-preview" and not a.get("expired")]
    assert len(relevant) == live_artifacts["total_count"] == m["sourceSignedArtifactsAtReview"]["totalFound"]
    historical_source = m["historicalDifferentSourceRun"]["sourceSha"]
    inspected_sha = {SOURCE,m["otherUnapprovedDraftSourceSha"]}
    assert relevant and all(a["workflow_run"]["head_sha"] not in inspected_sha for a in relevant)
    assert relevant[0]["workflow_run"]["head_sha"] == historical_source
    assert m["approvedImmutableCandidateSha"] is None
    assert m["approvedCommonSignedApkSha256"] is None
    assert m["approvedCommonSignedApkArtifactId"] is None
    assert m["ownerExecutionAuthorizationReference"] is None
    return {"namedSignedArtifactCount":len(relevant),"matchedInspectedSource":0,
            "historicalLatestHead":historical_source,
            "approvedCurrentCandidateSha":None,"approvedCurrentApkSha256":None}


def verify_blocked_closure_and_regressions(m: dict, baselines: list[dict]) -> None:
    assert len(baselines) == 5
    assert m["decision"]["matrixAccepted"] is False
    assert m["decision"]["independentSignedUpgradesAccepted"] == 0
    assert m["decision"]["required"] == 5
    assert m["decision"]["globalProductionDecision"] == "NO_GO"
    assert m["decision"]["publicationAuthorized"] is False
    assert all(v == "NOT_ELIGIBLE" for v in m["decision"]["permanentClosureProposals"].values())
    assert m["decision"]["counts"]["globalPermanentLastKnownClosed"] == 9
    assert m["decision"]["counts"]["globalPermanentTotal"] == 28
    assert m["historicalDifferentSourceRun"]["usableForCurrentMatrix"] is False
    assert m["historicalDifferentSourceRun"]["sourceSha"] not in {SOURCE, m["otherUnapprovedDraftSourceSha"]}
    assert not any(m["operations"].values())
    # Any attempt to promote a missing original case or a historical/mismatched
    # APK to PASS would violate this source-bound independent decision.


def evaluate(m: dict, files: Path, releases: Path, artifacts: Path) -> dict:
    verify_matrix_source_contract(m)
    checks = []
    zip_contents = {}
    for item in m["artifactEvidence"]:
        path = files / QA_ARTIFACT_FILES[item["name"]]
        summary, contents = verify_zip(
            path,item["zipSha256"],item["expectedInternalHashCount"]
        )
        summary["artifactId"]=item["artifactId"]
        summary["originRun"]=item["run"]
        checks.append(summary)
        zip_contents[item["name"]] = contents
    live_releases = {x["tag_name"]:x for x in (read_json(releases / (row["releaseTag"] + ".json"))
                    for row in m["baselineDecisions"])}
    baseline_checks = verify_baseline_contract(
        m,zip_contents["HISTORICAL_FIVE_APK_IDENTITY"],live_releases
    )
    shard_checks = verify_original_shard_findings(zip_contents)
    signed_artifacts = verify_no_current_common_signed_candidate(m,read_json(artifacts))
    verify_blocked_closure_and_regressions(m,baseline_checks)
    return {
        "result":"PASS_EVIDENCE_INTEGRITY_BUT_MATRIX_BLOCKED",
        "sourceSha":SOURCE,"signedMatrixAcceptance":{"accepted":0,"required":5},
        "baselineDecisions":baseline_checks,
        "artifactIntegrity":checks,
        "shards":shard_checks,
        "signedArtifactInventory":signed_artifacts,
        "allOriginalSignedUpgradeCasesActuallyExecuted":False,
        "publicationAuthorized":False,"permanentClosureProposalsEligible":False,
        "productionDecision":"NO_GO",
        "note":"Five-baseline historical APK identities verified. No current source-bound signed upgrades were executed or independently accepted."
    }


def main():
    a=argparse.ArgumentParser()
    a.add_argument("--matrix",type=Path,default=MATRIX)
    a.add_argument("--archives",type=Path,required=True)
    a.add_argument("--releases",type=Path,required=True)
    a.add_argument("--signed-artifacts",type=Path,required=True)
    a.add_argument("--report",type=Path,required=True)
    args=a.parse_args()
    d=evaluate(read_json(args.matrix),args.archives,args.releases,args.signed_artifacts)
    args.report.parent.mkdir(parents=True,exist_ok=True)
    args.report.write_text(json.dumps(d,ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    print(json.dumps({
        "result":d["result"], "accepted":0, "required":5,
        "zipArchiveCount":len(d["artifactIntegrity"]),
        "verifiedInternalHashes":sum(x["verifiedInternalSha256"] for x in d["artifactIntegrity"]),
        "sourceSha":d["sourceSha"],
        "publicationAuthorized":False},ensure_ascii=False))


if __name__=="__main__":
    main()
