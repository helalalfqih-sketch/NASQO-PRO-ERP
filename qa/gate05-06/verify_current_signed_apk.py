#!/usr/bin/env python3
"""Read-only verification of owner-approved current signed APK bytes.

This tool cannot build/sign an APK, access a signing key, or approve its own
provenance. The separately authorized owner must supply a reviewed JSON
approval describing the exact signed artifact and its source SHA. Without
those inputs this tool fails closed; synthetic test output is never evidence.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
from scripts.release_gates import (  # noqa: E402
    EXPECTED_CERT_SHA256,
    EXPECTED_PACKAGE,
    validate_candidate_apk_identity,
)

BASELINES = (1138, 1141, 1170, 1187, 1199)
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
SCHEME_SIGNER_RE = re.compile(
    r"(?im)^\s*(?:V(?:1|2|3(?:\.1)?|4)\s+)?Signer\s+#(\d+)\b"
)
COUNT_RE = re.compile(r"(?im)^\s*(?:number of signers|signer count)\s*:\s*(\d+)\s*$")


def approval_contract(record: object, approved_source: str) -> dict:
    if not isinstance(record, dict):
        raise ValueError("Owner approval must be a JSON object")
    if not isinstance(approved_source, str) or not COMMIT_RE.fullmatch(approved_source):
        raise ValueError("Approved immutable source SHA must be explicit and valid")
    if record.get("approvedForReadOnlyIdentityVerification") is not True:
        raise ValueError("Missing release-owner approval for this signed APK")
    if record.get("candidateSourceSha") != approved_source:
        raise ValueError("Approval source SHA differs from pinned candidate")
    if record.get("package") != EXPECTED_PACKAGE:
        raise ValueError("Approval package differs from authoritative contract")
    if record.get("requiredBaselineVersionCodes") != list(BASELINES):
        raise ValueError("Approval baseline list differs from authoritative contract")
    signed_hash = record.get("candidateApkSha256")
    if not isinstance(signed_hash, str) or SHA_RE.fullmatch(signed_hash) is None:
        raise ValueError("Approved signed APK SHA-256 is missing or malformed")
    if type(record.get("signedBuildRunId")) is not int or record["signedBuildRunId"] <= 0:
        raise ValueError("Release build workflow provenance is missing")
    if type(record.get("signedArtifactId")) is not int or record["signedArtifactId"] <= 0:
        raise ValueError("Exact signed artifact ID is missing")
    for field in ("approvedBy", "approvalUrl", "signedArtifactName"):
        if not isinstance(record.get(field), str) or not record[field].strip():
            raise ValueError(f"Release owner provenance is missing: {field}")
    if not record["approvalUrl"].startswith(
        "https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/"
    ):
        raise ValueError("Approval URL must point to this repository")
    return record


def signer_count(raw_apksigner: str) -> int:
    """Require one signer identity, possibly repeated across signature schemes."""
    labels = {int(n) for n in SCHEME_SIGNER_RE.findall(raw_apksigner)}
    counts = [int(n) for n in COUNT_RE.findall(raw_apksigner)]
    if counts and (len(set(counts)) != 1 or counts[0] != 1):
        raise AssertionError(f"Invalid explicit signer count: {counts!r}")
    if labels and labels != {1}:
        raise AssertionError(f"Multiple/unsupported signer indexes: {sorted(labels)}")
    # Authoritative release_gates.extract_cert_sha256 validates all certificate
    # digest lines and rejects duplicates/conflicts/ambiguous schemes.
    return 1


def verify_version(candidate_code: int) -> int:
    if type(candidate_code) is not int:
        raise AssertionError("APK versionCode must be an integer")
    if candidate_code <= max(BASELINES):
        raise AssertionError(
            f"Non-monotonic signed APK: {candidate_code} <= {max(BASELINES)}"
        )
    return candidate_code


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(4 * 1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def execute(tool: str, argv: list[str], out_path: Path, error_path: Path) -> str:
    try:
        cmd = [tool, *argv]
        result = subprocess.run(cmd, check=False, capture_output=True, text=True)
    except FileNotFoundError as exc:
        raise RuntimeError(f"Required Android Build Tool unavailable: {tool}") from exc
    out_path.write_text(result.stdout, encoding="utf-8")
    error_path.write_text(result.stderr, encoding="utf-8")
    if result.returncode != 0:
        raise RuntimeError(f"{tool} verification exited {result.returncode}")
    if not result.stdout.strip():
        raise RuntimeError(f"{tool} produced no verifiable output")
    return result.stdout


def inspect_signed_apk(apk: Path, approval: dict, source_sha: str,
                       aapt: str, apksigner: str, out: Path) -> dict:
    approval_contract(approval, source_sha)
    if not apk.is_file():
        raise FileNotFoundError("Owner-approved signed APK bytes were not provided")
    out.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(apk) as z:
        if "AndroidManifest.xml" not in z.namelist():
            raise ValueError("Not an Android APK with AndroidManifest.xml")
    actual_sha = file_sha256(apk)
    (out / "APK-SHA256.txt").write_text(
        actual_sha + "  " + apk.name + "\n", encoding="utf-8"
    )
    if actual_sha != approval["candidateApkSha256"]:
        raise AssertionError("Exact owner-approved APK byte SHA-256 mismatch")

    badging = execute(
        aapt, ["dump", "badging", str(apk)],
        out / "RAW-AAPT-BADGING.txt", out / "AAPT-STDERR.txt"
    )
    signature = execute(
        apksigner, ["verify", "--verbose", "--print-certs", str(apk)],
        out / "RAW-APKSIGNER-VERIFY.txt", out / "APKSIGNER-STDERR.txt"
    )
    number_of_signers = signer_count(signature)
    parsed = validate_candidate_apk_identity(
        cert_output=signature,
        badging_output=badging,
        actual_sha256=actual_sha,
        expected_sha256=approval["candidateApkSha256"],
        expected_cert_sha256=EXPECTED_CERT_SHA256,
        expected_package=EXPECTED_PACKAGE,
    )
    verify_version(parsed["versionCode"])
    result = {
        "schema": "nasqo.gate05-06.artifact-verification.v1",
        "sourceSha": source_sha,
        "signedBuildRunId": approval["signedBuildRunId"],
        "signedArtifactId": approval["signedArtifactId"],
        "approvalUrl": approval["approvalUrl"],
        "approvedByClaim": approval["approvedBy"],
        "approvalProvenanceExternallyAuthenticated": False,
        "currentApkSha256": actual_sha,
        "apkSizeBytes": apk.stat().st_size,
        "package": parsed["package"],
        "versionCode": parsed["versionCode"],
        "baselines": list(BASELINES),
        "authorizedCertificateSha256": parsed["certSha256"],
        "effectiveSignerCount": number_of_signers,
        "apksignerCryptographicVerification": "PASS",
        "GATE_05_TECHNICAL": "PASS",
        "GATE_06_TECHNICAL": "PASS",
        "permanentClosure": "PENDING_INDEPENDENT_PROVENANCE_AND_AUTHORIZED_REGISTRY_OWNER",
        "signingPerformed": False,
        "publicationPerformed": False,
        "rawAaptFile": "RAW-AAPT-BADGING.txt",
        "rawApksignerFile": "RAW-APKSIGNER-VERIFY.txt",
    }
    (out / "GATE05-06-RESULT.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    with (out / "SHA256SUMS").open("w", encoding="utf-8") as h:
        for name in sorted(p for p in out.iterdir()
                           if p.is_file() and p.name != "SHA256SUMS"):
            h.write(f"{file_sha256(name)}  {name.name}\n")
    return result


def main() -> int:
    p = argparse.ArgumentParser(description="Verify APPROVED signed APK only; never sign")
    p.add_argument("--apk", required=True, type=Path)
    p.add_argument("--approval", required=True, type=Path)
    p.add_argument("--source-sha", required=True)
    p.add_argument("--output-dir", required=True, type=Path)
    p.add_argument("--aapt", default="aapt")
    p.add_argument("--apksigner", default="apksigner")
    args = p.parse_args()
    try:
        if not args.approval.is_file():
            raise FileNotFoundError("Owner-supplied approval manifest is unavailable")
        manifest = json.loads(args.approval.read_text(encoding="utf-8"))
        result = inspect_signed_apk(
            args.apk, manifest, args.source_sha,
            args.aapt, args.apksigner, args.output_dir
        )
        print(json.dumps({
            "GATE_05_TECHNICAL": result["GATE_05_TECHNICAL"],
            "GATE_06_TECHNICAL": result["GATE_06_TECHNICAL"],
            "currentApkSha256": result["currentApkSha256"],
            "sourceSha": result["sourceSha"]
        }, ensure_ascii=False))
        return 0
    except (ValueError, AssertionError, RuntimeError, FileNotFoundError,
            OSError, zipfile.BadZipFile) as exc:
        print(f"NOT_ACCEPTED: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
