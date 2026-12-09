#!/usr/bin/env python3
"""Release-gate validators for signed Android upgrades.

Enforces:
- Authorized signing certificate SHA-256 continuity
- Package applicationId lock (com.indexesstore.nasqo_pro_erp)
- Monotonic versionCode increase (newCode > oldCode)
- Mandatory candidate APK & baseline APK SHA-256 integrity
- Android UID extraction & retention across in-place upgrade
- Compatible workflow inputs (API 36 + Play bundle + pending purchase mandatory for signed candidates)
- Revision-bound complete evidence across all mandatory baselines (including deduplicated aliases)
"""
import json
import re
from pathlib import Path
from typing import Dict, List, Optional
from scripts.release_gate_contract import (
    baseline_version_code, validate_matrix_contract, validate_baseline_evidence,
)


EXPECTED_PACKAGE = "com.indexesstore.nasqo_pro_erp"
EXPECTED_CERT_SHA256 = "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197"
REQUIRED_BASELINE_TAGS = {
    "android-v1138",
    "android-v1141",
    "android-preview-v1170",
    "android-preview-v1187",
    "android-preview-v1199",
}
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def validate_workflow_inputs(
    signed_candidate: bool,
    build_play_bundle: bool,
    test_pending_purchase: bool,
) -> int:
    """Validate workflow_dispatch input combinations and return required emulator API level."""
    if build_play_bundle and not signed_candidate:
        raise AssertionError("build_play_bundle=true requires signed_candidate=true")
    if signed_candidate and not build_play_bundle:
        raise AssertionError(
            "Incompatible workflow inputs: signed_candidate=true requires build_play_bundle=true (Android API 36)"
        )
    if signed_candidate and not test_pending_purchase:
        raise AssertionError(
            "Incompatible workflow inputs: signed_candidate=true requires test_pending_purchase=true"
        )
    return 36 if (build_play_bundle or test_pending_purchase) else 35


def validate_baseline_apk_sha256(actual_sha256: str, expected_sha256: str) -> str:
    actual = actual_sha256.strip().lower()
    expected = expected_sha256.strip().lower()
    if not SHA256_RE.fullmatch(actual):
        raise AssertionError(f"Malformed actual baseline APK SHA-256: {actual_sha256!r}")
    if not SHA256_RE.fullmatch(expected):
        raise AssertionError(f"Missing or malformed expected baseline APK SHA-256: {expected_sha256!r}")
    if actual != expected:
        raise AssertionError(f"Baseline APK SHA-256 mismatch: {actual} != {expected}")
    return actual


def extract_cert_sha256(apksigner_output: str) -> str:
    match = re.search(
        r"^Signer #1 certificate SHA-256 digest:\s*([0-9a-fA-F:]+)",
        apksigner_output,
        re.MULTILINE,
    )
    if not match:
        raise AssertionError("Missing Signer #1 certificate SHA-256 digest in apksigner output")
    return match.group(1).replace(":", "").lower()


def extract_badging_package_and_version(aapt_badging: str) -> tuple[str, int]:
    pkg_match = re.search(r"package:\s+name='([^']+)'", aapt_badging)
    ver_match = re.search(r"versionCode='(\d+)'", aapt_badging)
    if not pkg_match or not ver_match:
        raise AssertionError("Missing package name or versionCode in aapt badging output")
    return pkg_match.group(1), int(ver_match.group(1))


def extract_package_uid(dumpsys_text: str) -> str:
    matches = re.findall(r"\b(?:userId|appId)=(\d+)\b", dumpsys_text)
    if not matches:
        raise AssertionError("Missing package UID (userId/appId) in dumpsys output")
    uid = matches[0]
    if not uid.isdigit() or int(uid) <= 0:
        raise AssertionError(f"Invalid package UID extracted: {uid!r}")
    return uid


def validate_apk_candidate_gate(
    prev_cert_output: str,
    cand_cert_output: str,
    prev_badging: str,
    cand_badging: str,
    apk_sha256_verified: bool,
    expected_cert_sha256: str = EXPECTED_CERT_SHA256,
    expected_package: str = EXPECTED_PACKAGE,
) -> Dict[str, object]:
    if not apk_sha256_verified:
        raise AssertionError("Corrupted or unverified candidate APK SHA-256 checksum")

    prev_sha = extract_cert_sha256(prev_cert_output)
    cand_sha = extract_cert_sha256(cand_cert_output)
    expected = expected_cert_sha256.replace(":", "").lower()
    if prev_sha != expected:
        raise AssertionError(f"Previous APK signing certificate mismatch: {prev_sha} != {expected}")
    if cand_sha != expected:
        raise AssertionError(f"Candidate APK signing certificate mismatch: {cand_sha} != {expected}")

    prev_pkg, prev_code = extract_badging_package_and_version(prev_badging)
    cand_pkg, cand_code = extract_badging_package_and_version(cand_badging)
    if prev_pkg != expected_package:
        raise AssertionError(f"Previous APK package mismatch: {prev_pkg} != {expected_package}")
    if cand_pkg != expected_package:
        raise AssertionError(f"Candidate APK package mismatch: {cand_pkg} != {expected_package}")
    if cand_code <= prev_code:
        raise AssertionError(f"Non-monotonic versionCode: candidate {cand_code} <= baseline {prev_code}")

    return {
        "package": cand_pkg,
        "prevCode": prev_code,
        "candCode": cand_code,
        "certSha256": cand_sha,
    }


def validate_candidate_apk_identity(
    cert_output: str,
    badging_output: str,
    actual_sha256: str,
    expected_sha256: str,
    expected_cert_sha256: str = EXPECTED_CERT_SHA256,
    expected_package: str = EXPECTED_PACKAGE,
) -> Dict[str, object]:
    """Verify candidate APK SHA-256, cert continuity, package identity, and authoritative versionCode."""
    actual = (actual_sha256 or "").strip().lower()
    expected_sha = (expected_sha256 or "").strip().lower()
    if not SHA256_RE.fullmatch(actual):
        raise AssertionError(f"Missing or malformed candidate APK SHA-256: {actual_sha256!r}")
    if not SHA256_RE.fullmatch(expected_sha):
        raise AssertionError(f"Missing or malformed expected candidate APK SHA-256: {expected_sha256!r}")
    if actual != expected_sha:
        raise AssertionError(f"Candidate APK SHA-256 mismatch: {actual} != {expected_sha}")

    cand_sha = extract_cert_sha256(cert_output)
    expected_cert = expected_cert_sha256.replace(":", "").lower()
    if cand_sha != expected_cert:
        raise AssertionError(f"Candidate APK signing certificate mismatch: {cand_sha} != {expected_cert}")

    cand_pkg, cand_code = extract_badging_package_and_version(badging_output)
    if cand_pkg != expected_package:
        raise AssertionError(f"Candidate APK package mismatch: {cand_pkg} != {expected_package}")
    if type(cand_code) is not int or cand_code <= 1138:
        raise AssertionError(f"Invalid authoritative candidate versionCode: {cand_code!r}")

    return {
        "package": cand_pkg,
        "versionCode": cand_code,
        "certSha256": cand_sha,
        "candidateSha256": actual,
    }


def _dumpsys_field(dumpsys_text: str, key: str) -> str:
    if key == "userId":
        return extract_package_uid(dumpsys_text)
    match = re.search(r"\b" + re.escape(key) + r"=(\d+)\b", dumpsys_text)
    if not match:
        raise AssertionError(f"Missing dumpsys package field: {key}")
    return match.group(1)


def validate_installed_upgrade_state(
    old_dumpsys: str,
    new_dumpsys: str,
    install_output: str,
    expected_package: str = EXPECTED_PACKAGE,
) -> Dict[str, object]:
    if "Success" not in install_output:
        raise AssertionError(f"In-place upgrade did not succeed: {install_output.strip()}")
    if f"Package [{expected_package}]" not in new_dumpsys and expected_package not in new_dumpsys:
        raise AssertionError(f"Upgraded package mismatch; expected {expected_package}")

    old_uid = extract_package_uid(old_dumpsys)
    new_uid = extract_package_uid(new_dumpsys)
    if old_uid != new_uid:
        raise AssertionError(f"Android UID changed across upgrade: {old_uid} != {new_uid}")

    old_code = int(_dumpsys_field(old_dumpsys, "versionCode"))
    new_code = int(_dumpsys_field(new_dumpsys, "versionCode"))
    if old_code < 1138:
        raise AssertionError(f"Unsupported baseline versionCode: {old_code}")
    if new_code <= old_code:
        raise AssertionError(f"Non-monotonic installed versionCode: {new_code} <= {old_code}")

    return {
        "package": expected_package,
        "oldCode": old_code,
        "newCode": new_code,
        "uid": new_uid,
    }


def validate_matrix_gate_summary(
    matrix_entries: List[dict],
    job_results: Dict[str, str],
    evidence_dirs: Dict[str, str],
    candidate_sha256: str,
    expected_head_sha: str,
    require_purchase_acceptance: bool = True,
    required_purchase_tags: Optional[List[str]] = None,
    candidate_version_code: Optional[int] = None,
) -> Dict[str, object]:
    """Fail candidate approval on any non-success job, missing artifact/hash, or incomplete evidence."""
    cand_sha = (candidate_sha256 or "").strip().lower()
    if not SHA256_RE.fullmatch(cand_sha):
        raise AssertionError(f"Missing or malformed candidate APK SHA-256: {candidate_sha256!r}")
    head_sha = (expected_head_sha or "").strip().lower()
    if not re.fullmatch(r"[0-9a-f]{40}", head_sha):
        raise AssertionError(f"Missing or malformed expected head SHA: {expected_head_sha!r}")
    if type(candidate_version_code) is not int or candidate_version_code <= 1138:
        raise AssertionError(
            f"Missing or invalid authoritative candidate versionCode: {candidate_version_code!r}"
        )

    for job_name in ("flutter-hybrid", "prepare-upgrade-matrix", "signed-upgrade"):
        status = job_results.get(job_name, "missing")
        if status != "success":
            raise AssertionError(f"Mandatory gate job {job_name} did not succeed: {status}")

    if not matrix_entries:
        raise AssertionError("Upgrade matrix is empty")

    if require_purchase_acceptance is not True:
        raise AssertionError("Mandatory purchase acceptance cannot be disabled")
    contract = validate_matrix_contract(matrix_entries, REQUIRED_BASELINE_TAGS, required_purchase_tags)

    verified_tags = []
    for entry in matrix_entries:
        tag = str(entry["baseline_tag"])
        ev_path_str = evidence_dirs.get(tag)
        if not ev_path_str:
            raise AssertionError(f"Missing upgrade evidence artifact for {tag}")
        ev_dir = Path(ev_path_str)
        if not ev_dir.is_dir():
            raise AssertionError(f"Missing upgrade evidence directory for {tag}: {ev_dir}")

        for required_file in ("result.json", "pre-upgrade-data-result.json", "upgrade-data-result.json"):
            fpath = ev_dir / required_file
            if not fpath.is_file():
                raise AssertionError(f"Incomplete evidence for {tag}: missing {required_file}")
            payload = json.loads(fpath.read_text(encoding="utf-8"))
            if payload.get("result") != "PASS":
                raise AssertionError(f"Gate check failed for {tag} in {required_file}: {payload.get('result')}")

        res_payload = json.loads((ev_dir / "result.json").read_text(encoding="utf-8"))
        if res_payload.get("package") != EXPECTED_PACKAGE:
            raise AssertionError(f"Package mismatch in result.json for {tag}: {res_payload.get('package')!r}")
        if res_payload.get("uidRetained") is not True:
            raise AssertionError(f"UID retention not confirmed for {tag}")
        old_code = res_payload.get("oldCode")
        new_code = res_payload.get("newCode")
        if type(old_code) is not int or type(new_code) is not int or old_code < 1138 or new_code <= old_code:
            raise AssertionError(f"Invalid versionCode progression for {tag}: {old_code} -> {new_code}")
        if new_code != candidate_version_code:
            raise AssertionError(
                f"Candidate versionCode mismatch for {tag}: {new_code} != {candidate_version_code}"
            )
        if str(res_payload.get("candidateSha256") or "").lower() != cand_sha:
            raise AssertionError(
                f"Candidate artifact hash mismatch for {tag}: {res_payload.get('candidateSha256')!r} != {cand_sha!r}"
            )
        validate_baseline_evidence(tag, contract, res_payload)
        if str(res_payload.get("headSha") or "").lower() != head_sha:
            raise AssertionError(
                f"Evidence revision mismatch for {tag}: {res_payload.get('headSha')!r} != {head_sha!r}"
            )

        pre_payload = json.loads((ev_dir / "pre-upgrade-data-result.json").read_text(encoding="utf-8"))
        data_payload = json.loads((ev_dir / "upgrade-data-result.json").read_text(encoding="utf-8"))
        if not pre_payload.get("canonicalSha256") or pre_payload.get("canonicalSha256") != data_payload.get("canonicalSha256"):
            raise AssertionError(f"Pre/post canonical hash mismatch for {tag}")
        if data_payload.get("integrity") != "ok" or data_payload.get("foreignKeyErrors") != 0:
            raise AssertionError(f"SQLite integrity check incomplete for {tag}")
        if data_payload.get("backupSourcePreserved") is not True:
            raise AssertionError(f"Missing backupSourcePreserved assertion for {tag}")
        roundtrip = data_payload.get("backupRoundtrip")
        if not isinstance(roundtrip, dict) or roundtrip.get("restoredVerified") is not True:
            raise AssertionError(f"Missing backupRoundtrip.restoredVerified assertion for {tag}")

        if contract[tag][2]:
            purchase_file = ev_dir / "purchase-result.json"
            if not purchase_file.is_file():
                raise AssertionError(f"Absent purchase acceptance result for {tag}")
            purchase_payload = json.loads(purchase_file.read_text(encoding="utf-8"))
            if (
                purchase_payload.get("result") != "PASS"
                or purchase_payload.get("journalBalanced") is not True
                or purchase_payload.get("stockMovements") != 2
                or purchase_payload.get("newInvoicesAfterRestart") != 1
            ):
                raise AssertionError(f"Incomplete or failed purchase acceptance for {tag}")

        verified_tags.extend([tag, *entry.get("aliases", [])])

    return {
        "result": "PASS",
        "verifiedTags": verified_tags,
        "candidateSha256": cand_sha,
        "candidateVersionCode": candidate_version_code,
        "headSha": head_sha,
    }
