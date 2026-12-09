#!/usr/bin/env python3
"""Release-gate validators for signed Android upgrades.

Enforces:
- Authorized signing certificate SHA-256 continuity
- Package applicationId lock (com.indexesstore.nasqo_pro_erp)
- Monotonic versionCode increase (newCode > oldCode)
- Valid APK signature & SHA-256 integrity
- Android UID retention across in-place upgrade
"""
import re
from typing import Dict


EXPECTED_PACKAGE = "com.indexesstore.nasqo_pro_erp"
EXPECTED_CERT_SHA256 = "649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197"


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


def _dumpsys_field(dumpsys_text: str, key: str) -> str:
    pattern = r"(?:userId|appId)" if key == "userId" else re.escape(key)
    match = re.search(r"\b" + pattern + r"=(\d+)", dumpsys_text)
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

    old_uid = _dumpsys_field(old_dumpsys, "userId")
    new_uid = _dumpsys_field(new_dumpsys, "userId")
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
    matrix_entries: list[dict],
    job_results: dict[str, str],
    evidence_dirs: dict[str, str],
) -> dict[str, object]:
    """Fail candidate approval on any non-success job, missing artifact, or incomplete evidence."""
    import json
    from pathlib import Path

    for job_name in ("flutter-hybrid", "prepare-upgrade-matrix", "signed-upgrade"):
        status = job_results.get(job_name, "missing")
        if status != "success":
            raise AssertionError(f"Mandatory gate job {job_name} did not succeed: {status}")

    if not matrix_entries:
        raise AssertionError("Upgrade matrix is empty")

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
        verified_tags.append(tag)

    return {"result": "PASS", "verifiedTags": verified_tags}

