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
import argparse
import json
import re
import runpy
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Optional

try:
    from scripts.android_runtime_acceptance import validate_operational_home
    from scripts.release_gate_contract import (
        baseline_version_code, validate_matrix_contract, validate_baseline_evidence,
    )
except ModuleNotFoundError as exc:
    if exc.name != "scripts":
        raise
    from android_runtime_acceptance import validate_operational_home
    from release_gate_contract import (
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


RAW_CERT_SHA256_RE = re.compile(
    r"^(?:[0-9a-fA-F]{64}|(?:[0-9a-fA-F]{2}:){31}[0-9a-fA-F]{2})$"
)
CERT_SHA256_LINE_RE = re.compile(
    r"^(?P<label>Signer\s+#(?P<legacy_idx>\d+)\s*:?|(?P<scheme>V(?:1|2|3(?:\.1)?|4))\s+Signer(?:\s*#(?P<modern_idx>\d+)\s*:?|\s*:))\s+certificate\s+SHA-256\s+digest:\s*(?P<digest>[^\r\n]*)$"
)
ANY_CERT_SHA256_LINE_RE = re.compile(r"certificate\s+SHA-256\s+digest:", re.IGNORECASE)
APKSIGNER_FAILURE_RE = re.compile(
    r"(?:\bDOES NOT VERIFY\b|Failed to verify|^\s*ERROR:)",
    re.MULTILINE | re.IGNORECASE,
)


def _normalize_cert_sha256(raw_digest: str, error_context: str) -> str:
    if not isinstance(raw_digest, str):
        raise AssertionError(f"{error_context}: {raw_digest!r}")
    stripped = raw_digest.strip()
    if not RAW_CERT_SHA256_RE.fullmatch(stripped):
        raise AssertionError(f"{error_context}: {raw_digest!r}")
    return stripped.replace(":", "").lower()


def extract_cert_sha256(apksigner_output: str) -> str:
    if not isinstance(apksigner_output, str) or not apksigner_output.strip():
        raise AssertionError("Empty apksigner certificate output")
    if APKSIGNER_FAILURE_RE.search(apksigner_output):
        raise AssertionError("APK cryptographic signature verification failed in apksigner output")

    seen_signers = set()
    digests = set()
    for line in apksigner_output.splitlines():
        stripped = line.strip()
        if not ANY_CERT_SHA256_LINE_RE.search(stripped):
            continue
        match = CERT_SHA256_LINE_RE.fullmatch(stripped)
        if not match:
            raise AssertionError(
                f"Unrecognized or ambiguous certificate SHA-256 digest line: {stripped!r}"
            )
        raw_label = match.group("label")
        idx_raw = match.group("legacy_idx") or match.group("modern_idx")
        if idx_raw is not None:
            idx = int(idx_raw)
            if idx == 0 or idx_raw != str(idx):
                raise AssertionError(
                    f"Unrecognized or ambiguous signer index in apksigner output: {raw_label!r}"
                )
            if idx != 1:
                raise AssertionError(
                    f"Ambiguous multiple signers in apksigner output: {raw_label!r}"
                )
        scheme = match.group("scheme") or "LEGACY"
        canonical_signer = (scheme, 1)
        if canonical_signer in seen_signers:
            raise AssertionError(
                f"Ambiguous duplicate signer entry in apksigner output: {scheme} #1 ({raw_label!r})"
            )
        if (scheme == "LEGACY" and any(s != "LEGACY" for s, _ in seen_signers)) or (
            scheme != "LEGACY" and ("LEGACY", 1) in seen_signers
        ):
            raise AssertionError(
                f"Ambiguous mixed legacy and scheme-qualified signer labels in apksigner output: {raw_label!r}"
            )
        seen_signers.add(canonical_signer)

        digests.add(
            _normalize_cert_sha256(
                match.group("digest"),
                "Malformed certificate SHA-256 digest in apksigner output",
            )
        )

    if not digests:
        raise AssertionError("Missing signer certificate SHA-256 digest in apksigner output")
    if len(digests) != 1:
        raise AssertionError(
            f"Conflicting certificate SHA-256 digests in apksigner output: {sorted(digests)}"
        )
    return next(iter(digests))


def validate_authorized_cert_sha256(
    apksigner_output: str,
    expected_cert_sha256: str = EXPECTED_CERT_SHA256,
    label: str = "APK",
) -> str:
    expected = _normalize_cert_sha256(
        expected_cert_sha256,
        "Missing or malformed expected signing certificate SHA-256",
    )
    actual = extract_cert_sha256(apksigner_output)
    if actual != expected:
        raise AssertionError(f"{label} signing certificate mismatch: {actual} != {expected}")
    return actual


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

    prev_sha = validate_authorized_cert_sha256(
        prev_cert_output, expected_cert_sha256, label="Previous APK"
    )
    cand_sha = validate_authorized_cert_sha256(
        cand_cert_output, expected_cert_sha256, label="Candidate APK"
    )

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

    cand_sha = validate_authorized_cert_sha256(
        cert_output, expected_cert_sha256, label="Candidate APK"
    )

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


def _validate_migrated_purchase(ev: Path, tag: str, head_sha: str, pre: dict, post: dict) -> None:
    """Recompute evidence on every baseline, independent of optional fixture runs."""
    if not __debug__:
        raise RuntimeError("Upgrade checks require Python assertions")
    files = (
        "pre-upgrade.db", "post-upgrade.db", "upgrade-database-identity.txt",
        "previous-package.txt", "update-package.txt", "migrated-before.db", "migrated-after.db",
        "migrated-purchase-result.json", "migrated-purchase-home.xml",
        "migrated-purchase-reopened.xml", "migrated-purchase-priced.xml", "migrated-purchase-saved.xml",
        "migrated-purchase-selected-B.xml", "migrated-purchase-supplier.xml",
    )
    for name in files:
        if not (ev / name).is_file() or not (ev / name).stat().st_size:
            raise AssertionError(f"Missing migrated purchase evidence for {tag}: {name}")
    identity = (ev / "upgrade-database-identity.txt").read_text().strip()
    claimed = json.loads((ev / "migrated-purchase-result.json").read_text())
    if (not re.fullmatch(r"[1-9]\d*:[1-9]\d*:[1-9]\d*", identity)
            or claimed.get("databaseBefore") != identity or claimed.get("databaseAfter") != identity):
        raise AssertionError(f"Migrated DB identity changed for {tag}")
    for filename in ("previous-package.txt", "update-package.txt"):
        if extract_package_uid((ev / filename).read_text()) != identity.split(":")[-1]:
            raise AssertionError(f"Migrated DB UID mismatch for {tag}")
    if claimed.get("baselineTag") != tag or claimed.get("headSha") != head_sha or claimed.get("sdk") != 36:
        raise AssertionError(f"Migrated purchase target mismatch for {tag}")

    verifier = runpy.run_path(str(Path(__file__).with_name("verify-android-upgrade-data.py")))
    manifest = ev / "pre-upgrade-manifest.json"
    baseline = verifier["verify_db"](ev / "pre-upgrade.db", manifest)
    if baseline["userVersion"] != 10 or pre != baseline:
        raise AssertionError(f"Invalid v10 baseline proof for {tag}")
    upgraded = verifier["verify_migration"](ev / "post-upgrade.db", manifest)
    restored = post.get("backupRoundtrip")
    if (post.get("schemaVerified") is not True or not all(post.get(k) == v for k, v in upgraded.items())
            or restored.get("restoredSchemaVerified") is not True or restored.get("restoredUserVersion") != 11
            or restored.get("restoredJournalMinor") != upgraded["journalBalancedMinor"]
            or restored.get("restoredBalances") != upgraded["balancesVerified"]):
        raise AssertionError(f"Invalid v11 migration or backup evidence for {tag}")
    for stage in ("home", "reopened"):
        validate_operational_home((ev / f"migrated-purchase-{stage}.xml").read_bytes(), verifier["COMPANY_NAME"])
    for stage, required in (("supplier", "QA Supplier 1"), ("selected-B", "QA Upgrade Item B"),
                            ("priced", "1,250"), ("saved", "فاتورة جديدة")):
        tree = ET.parse(ev / f"migrated-purchase-{stage}.xml")
        if not any(required in n.get(k, "") for n in tree.iter("node")
                   if n.get("package") == EXPECTED_PACKAGE for k in ("text", "content-desc")):
            raise AssertionError(f"Missing migrated purchase UI proof for {tag}: {stage}")
    actual = verifier["verify_migrated_purchase"](ev / "migrated-before.db", ev / "migrated-after.db", manifest)
    if any(type(claimed.get(k)) is not type(v) or claimed[k] != v for k, v in actual.items()):
        raise AssertionError(f"Migrated purchase result does not match SQLite for {tag}")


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

        # Re-evaluate the captured runtime evidence instead of trusting a PASS flag.
        for required_file in ("pre-upgrade-manifest.json", "update-ui.xml", "runtime-ui-result.json"):
            if not (ev_dir / required_file).is_file():
                raise AssertionError(f"Missing operational UI evidence for {tag}: {required_file}")
        manifest = json.loads((ev_dir / "pre-upgrade-manifest.json").read_text(encoding="utf-8"))
        if not isinstance(manifest, dict):
            raise AssertionError(f"Invalid workspace manifest for {tag}")
        runtime = validate_operational_home((ev_dir / "update-ui.xml").read_bytes(), manifest.get("companyName"))
        claimed_runtime = json.loads((ev_dir / "runtime-ui-result.json").read_text(encoding="utf-8"))
        if res_payload.get("operationalUiReady") is not True or claimed_runtime != runtime:
            raise AssertionError(f"Operational UI evidence mismatch for {tag}")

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

        _validate_migrated_purchase(ev_dir, tag, head_sha, pre_payload, data_payload)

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


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Release-gate validators for signed Android upgrades")
    sub = parser.add_subparsers(dest="cmd", required=True)
    cert_cmd = sub.add_parser("verify-cert", help="Validate captured apksigner --print-certs output")
    cert_cmd.add_argument("cert_file", type=Path)
    cert_cmd.add_argument("--expected-cert", default=EXPECTED_CERT_SHA256)
    cert_cmd.add_argument("--label", default="APK")
    cert_cmd.add_argument("--build-tools-version", default="")
    args = parser.parse_args(argv)

    if args.cmd == "verify-cert":
        cert_sha = validate_authorized_cert_sha256(
            args.cert_file.read_text(encoding="utf-8"),
            expected_cert_sha256=args.expected_cert,
            label=args.label,
        )
        payload = {"result": "PASS", "label": args.label, "certSha256": cert_sha}
        if args.build_tools_version:
            payload["buildToolsVersion"] = args.build_tools_version
        print(json.dumps(payload))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
