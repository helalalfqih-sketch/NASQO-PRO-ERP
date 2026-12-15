#!/usr/bin/env python3
"""Fail-closed, read-only Shard B preparation. No adb, signing or dispatch."""
import copy
import json
import re
import subprocess
from pathlib import Path
from scripts.release_gate_contract import baseline_version_code

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = Path(__file__).with_name("PREFLIGHT-1170-1187-20261212.json")
BASE_SHA = "7bbc553463d089e9a20841448ead077b9b8c2f5a"
WORKFLOW_BLOB = "60f702f5cc73aad03d2817e847b7aa6fd21ac0d7"
PKG = "com.indexesstore.nasqo_pro_erp"
CERT = "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197"
EXPECTED = {
  1170: ("android-preview-v1170", 460913370, "98e59fd8c5f72c763d7dd40c3aa11478a4664077",
         801512138, "NASQO-PRO-ERP-1.0.170.apk", 59901897,
         "f242cfde445e0a2406cbeba4dde4c66340340cf0031270d25f0faa236d1aea37"),
  1187: ("android-preview-v1187", 461069668, "e718646a90a3f78cd8db6f8c3337b1c680b83022",
         802306620, "NASQO-PRO-ERP-1.0.187.apk", 60019127,
         "c9a90a9ad27fd029c868c7112489d2a82d8d974ad7b9c650a9f7254b7b74ac67"),
}
SHA40 = re.compile("^[a-f0-9]{40}$")
SHA64 = re.compile("^[a-f0-9]{64}$")


def load():
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def validate_baselines(data, releases=None, refs=None):
    if data["packageName"] != PKG or data["expectedSignerSha256"] != CERT:
        raise AssertionError("Package or signer pin drift")
    if data["requiredBaselines"] != [1170, 1187] or data["signedUpgradesRequired"] != 2:
        raise AssertionError("Shard B ownership must be exactly 1170 and 1187")
    if data["originalReleaseContract"]["integrationReferenceSha"] != BASE_SHA:
        raise AssertionError("Unexpected source base SHA")
    items = data["historicalBaselines"]
    if len(items) != 2 or {b["versionCode"] for b in items} != set(EXPECTED):
        raise AssertionError("Baseline missing, duplicated or out of ownership")
    for row in items:
        code = row["versionCode"]
        tag, release_id, source_sha, asset_id, name, size, digest = EXPECTED[code]
        apk = row["canonicalApk"]
        if (row["tag"], row["releaseId"], row["sourceSha"]) != (tag, release_id, source_sha):
            raise AssertionError("Published tag or commit provenance changed")
        if (apk["assetId"], apk["name"], apk["size"], apk["sha256"]) != (
            asset_id, name, size, digest
        ) or not SHA64.fullmatch(digest):
            raise AssertionError("Audited APK filename/id/hash/size mismatch")
        if baseline_version_code(tag) != code or not row["certificateAndPackageVerifiedInHistoricAudit"]:
            raise AssertionError("Baseline version or real historical APK audit missing")
        aliases = row["aliases"]
        if code == 1170 and aliases:
            raise AssertionError("1170 has no generic APK filename asset")
        if code == 1187 and aliases != [
            {"name":"NASQO-PRO-ERP.apk", "assetId":802306624, "size":size, "sha256":digest}
        ]:
            raise AssertionError("1187 alias must match original APK bytes")
        if releases is not None and refs is not None:
            matches = [r for r in releases if r.get("tag_name") == tag
                       and not r.get("draft") and r.get("published_at")]
            if len(matches) != 1:
                raise AssertionError("Published release not unique")
            release = matches[0]
            git_ref = refs.get(tag)
            if (release["id"] != release_id or release["target_commitish"] != source_sha or
                git_ref is None or git_ref["object"]["type"] != "commit" or
                git_ref["object"]["sha"] != source_sha):
                raise AssertionError("Published source / Git ref mismatch")
            actual = [a for a in release["assets"] if a["name"].endswith(".apk")]
            expected_assets = {(asset_id, name), *[(a["assetId"], a["name"]) for a in aliases]}
            if {(a["id"],a["name"]) for a in actual} != expected_assets:
                raise AssertionError("APK asset list not equal to audited alias list")
            if any(a["digest"] != "sha256:" + digest or a["size"] != size for a in actual):
                raise AssertionError("APK alias digest or size mismatch")
            if not any(a["id"] == row["checksumAsset"]["assetId"] and
                       a["name"] == "SHA256SUMS.txt" for a in release["assets"]):
                raise AssertionError("Release checksum manifest missing")


def source_contract_valid():
    actual = subprocess.check_output(
        ["git","hash-object",str(ROOT / ".github/workflows/flutter-hybrid-preview.yml")],
        cwd=ROOT, text=True).strip()
    if actual != WORKFLOW_BLOB:
        raise AssertionError("Protected release workflow not source-locked")
    text = (ROOT / ".github/workflows/flutter-hybrid-preview.yml").read_text()
    for marker in ("  signed-upgrade-gate:", "  signed-upgrade:",
                   "  prepare-upgrade-matrix:", "  reject-legacy-publication:"):
        if marker not in text:
            raise AssertionError("Missing original mandatory release gate")
    if "  contents: write" in text:
        raise AssertionError("Unexpected publication permission")


def unsafe_db_replacement():
    source = (ROOT / "scripts/verify-android-release-upgrade.sh").read_text()
    return ("adb shell cp /data/local/tmp/nasqo-pre-upgrade.db" in source
            or "adb shell rm -f" in source and "DB_PATH" in source)


def blockers(data):
    c = data["candidate"]
    env = data["environment"]
    b = []
    if not c["approvedImmutableSourceSha"] or not SHA40.fullmatch(c["approvedImmutableSourceSha"]):
        b.append("NO_APPROVED_IMMUTABLE_CANDIDATE")
    if not c["commonSignedApkSha256"] or not SHA64.fullmatch(c["commonSignedApkSha256"]) or not c["commonSignedApkArtifactId"]:
        b.append("NO_VERIFIED_COMMON_SIGNED_APK")
    if type(c["signedApkVersionCode"]) is not int or c["signedApkVersionCode"] <= 1199:
        b.append("NO_CURRENT_MONOTONIC_SIGNED_VERSION")
    if c["signedApkSignerSha256"] != CERT:
        b.append("NO_CURRENT_SIGNER_VERIFICATION")
    if not c["explicitOwnerApprovalReference"] or not c["signingAuthorized"]:
        b.append("NO_SEPARATE_EXPLICIT_OWNER_AUTHORIZATION")
    if not c["designatedCommonMatrixOwner"] or not c["sameApprovedApkAsOtherShards"]:
        b.append("NO_CONFIRMED_SINGLE_COMMON_MATRIX_OWNER")
    if unsafe_db_replacement() or env["unsafeVerifierMustBeReplacedBeforeExecution"]:
        b.append("UNSAFE_DB_REPLACEMENT_TEST_HARNESS")
    if env["publicationEnabled"] or c["ownerPublicationAuthorized"]:
        b.append("PUBLICATION_MUST_BE_DISABLED")
    if not env["isolatedSyntheticEmulatorsRequired"] or env["userOrProductionDatabaseAllowed"]:
        b.append("ISOLATED_SYNTHETIC_ENVIRONMENT_NOT_CONFIRMED")
    return b


def result(data):
    validate_baselines(data)
    source_contract_valid()
    if (data["status"] != "BLOCKED_PREREQUISITES_NOT_EXECUTED"
            or data["signedUpgradesAccepted"] != 0
            or not data["noSigningWorkflowDispatched"]
            or not data["noProductionDataTouched"]
            or any(x["currentSignedInPlaceUpgrade"] != "NOT_EXECUTED"
                   or x["acceptance"] is not None for x in data["historicalBaselines"])):
        raise AssertionError("False current signed acceptance or execution claim")
    blockers_now = blockers(data)
    if not blockers_now:
        raise AssertionError("Prerequisites require human and independently verified artifact evidence")
    return {"result":"PASS_READ_ONLY_PREREQUISITE_AUDIT",
            "signedMatrix":"BLOCKED", "accepted":0, "required":2,
            "baselines":[1170,1187], "blockers":blockers_now,
            "publication":"DISABLED", "decision":"NO_GO"}


if __name__ == "__main__":
    print(json.dumps(result(load()), indent=2, ensure_ascii=False))
