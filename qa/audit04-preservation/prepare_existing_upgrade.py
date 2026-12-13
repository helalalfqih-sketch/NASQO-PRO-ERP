#!/usr/bin/env python3
"""Fail-closed, non-replacing prerequisite for the original upgrade fixture.

Record identity before supported app operations, then capture the same installed
database with preservation.py and run the unchanged historical verifier against
an independently generated, disposable host-only oracle. This does not create
history on a device, install APKs, grant privileges, sign, or approve upgrades.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import runpy
import shutil
import sys
import tempfile

import preservation as p

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.release_gate_contract import baseline_version_code

BASELINE_MANIFEST = ROOT / "qa/release-identity/VERIFIED-BASELINE-MANIFEST-20261212.json"
BASELINES = {1138, 1141, 1170, 1187, 1199}
VERIFIER = ROOT / "scripts/verify-android-upgrade-data.py"
DIGEST = re.compile(r"[0-9a-f]{64}")


def file_sha(path):
    with Path(path).open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_new(path, value):
    with Path(path).open("x", encoding="utf-8") as handle:
        handle.write(p.canonical(value) + "\n")


def baseline_binding(tag, apk, manifest_path=BASELINE_MANIFEST):
    manifest = read_json(manifest_path)
    code = baseline_version_code(tag)
    if code not in BASELINES or manifest["canonicalAppId"] != p.PACKAGE:
        raise ValueError("Unapproved historical baseline identity")
    matches = [b for b in manifest["baselines"] if b["versionCode"] == code and
               tag in {b["canonicalTag"], *(a["tag"] for a in b["releaseTagAliases"])}]
    if len(matches) != 1:
        raise ValueError("Baseline tag is missing or ambiguous")
    expected = matches[0]["canonicalApk"]
    digest = file_sha(apk)
    if digest != expected["sha256"] or Path(apk).stat().st_size != expected["bytes"]:
        raise ValueError("Historical APK bytes do not match approved manifest")
    return {"tag": tag, "version_code": code, "apk_sha256": digest,
            "apk_bytes": expected["bytes"], "manifest_sha256": file_sha(manifest_path)}


def installed_identity(serial, *, approved=False, runner=p._run):
    if approved is not True or not re.fullmatch(r"emulator-[0-9]+", serial):
        raise ValueError("Explicit authorized synthetic emulator required")

    def read(*args):
        return runner(["adb", "-s", serial, *args]).strip()

    if read("get-serialno") != serial or read("shell", "getprop", "ro.kernel.qemu") != "1":
        raise ValueError("Not the explicitly selected emulator")
    package = read("shell", "dumpsys", "package", p.PACKAGE)
    uids = set(re.findall(r"\buserId=(\d+)\b", package))
    codes = set(re.findall(r"\bversionCode=(\d+)\b", package))
    if len(uids) != 1 or len(codes) != 1 or p.PACKAGE not in package:
        raise ValueError("Ambiguous installed identity")
    identity = {"package": p.PACKAGE, "uid": int(next(iter(uids))),
                "device": serial, "version_code": int(next(iter(codes))),
                "database_identity": read("shell", "stat", "-c", "%d:%i:%u", p.DB_PATH)}
    p.verify_identity(identity, identity)
    return identity


def record_initial(serial, tag, apk, output, *, approved=False, runner=p._run,
                   manifest_path=BASELINE_MANIFEST):
    output = Path(output)
    if output.exists():
        raise ValueError("Do not overwrite prior initial identity evidence")
    binding = baseline_binding(tag, apk, manifest_path)
    identity = installed_identity(serial, approved=approved, runner=runner)
    if identity["version_code"] != binding["version_code"]:
        raise ValueError("Installed historical versionCode differs from verified APK")
    result = {"schema": "nasqo.synthetic-preparation.initial.v1",
              "baseline": binding, "identity": identity,
              "scope": "INITIAL_IDENTITY_BEFORE_SUPPORTED_APP_OPERATIONS"}
    write_new(output, result)
    return result


def validate_receipt(receipt_path, initial_path, binding):
    initial = read_json(initial_path)
    receipt = read_json(receipt_path)
    if initial.get("schema") != "nasqo.synthetic-preparation.initial.v1" or initial.get("baseline") != binding:
        raise ValueError("Initial identity is not bound to verified baseline bytes")
    p.verify_identity(initial["identity"], initial["identity"])
    if (initial["identity"]["version_code"] != binding["version_code"] or
        receipt.get("synthetic") is not True or receipt.get("database_replaced") is not False or
        receipt.get("method") != "supported-app-operations" or
        receipt.get("initial_identity_sha256") != file_sha(initial_path) or
        receipt.get("baseline_tag") != binding["tag"] or not receipt.get("operations")):
        raise ValueError("Missing source-bound, non-replacing application fixture receipt")
    root = Path(receipt_path).resolve().parent
    keys = set()
    for op in receipt["operations"]:
        for field in ("table", "key_column", "id", "evidence", "evidence_sha256"):
            if field not in op:
                raise ValueError("Incomplete persisted operation receipt")
        if not isinstance(op["id"], (str, int)) or isinstance(op["id"], bool):
            raise ValueError("Invalid persisted operation identity")
        key = (op["table"], op["key_column"], op["id"])
        if key in keys:
            raise ValueError("Duplicate fixture operation identity")
        keys.add(key)
        relative = Path(op["evidence"])
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("Operation evidence must be a local relative path")
        evidence = (root / relative).resolve(strict=True)
        if not evidence.is_relative_to(root) or not evidence.is_file() or not evidence.stat().st_size:
            raise ValueError("Operation evidence missing or outside receipt directory")
        digest = op["evidence_sha256"]
        if not isinstance(digest, str) or not DIGEST.fullmatch(digest) or file_sha(evidence) != digest:
            raise ValueError("Operation evidence SHA256 mismatch")
    return initial, receipt


def prepare(serial, tag, apk, initial_path, receipt_path, output, *, approved=False,
            runner=p._run, manifest_path=BASELINE_MANIFEST):
    output = Path(output)
    if output.exists():
        raise ValueError("Do not overwrite prior upgrade preparation evidence")
    binding = baseline_binding(tag, apk, manifest_path)
    initial, receipt = validate_receipt(receipt_path, initial_path, binding)
    current = installed_identity(serial, approved=approved, runner=runner)
    p.verify_identity(initial["identity"], current)
    if current["version_code"] != binding["version_code"]:
        raise ValueError("Baseline version changed during fixture preparation")
    # Existing collector performs only force-stop, stat, hashes and read-only pulls.
    output.mkdir(parents=True, exist_ok=False)
    capture_dir = output / "pre-upgrade-capture"
    actual = p.capture(serial, capture_dir, receipt, approved=approved, runner=runner)
    p.verify_identity(initial["identity"], actual["identity"])
    if actual["identity"]["version_code"] != binding["version_code"]:
        raise ValueError("Captured baseline version mismatch")
    p._validate_manifest(actual["snapshot"])

    # The existing oracle is generated independently, in a NEW temporary host
    # database. Never seed the installed database or derive expected rows from it.
    oracle = runpy.run_path(str(VERIFIER))
    required = set(oracle["REQUIRED_V10_TABLES"])
    if len(required) != 26 or not required.issubset(actual["snapshot"]["tables"]):
        raise ValueError("Original 26-table preservation coverage missing")
    with tempfile.TemporaryDirectory(prefix="nasqo-host-upgrade-oracle-") as temp:
        folder = Path(temp)
        reference_db = folder / "reference-only.db"
        manifest = folder / "expected.json"
        oracle["seed_db"](reference_db, manifest, allow_create=True)
        expected = read_json(manifest)
        if set(expected["canonicalRecords"]) != required:
            raise ValueError("Original expected fixture table coverage changed")
        report = oracle["verify_db"](capture_dir / "installed.db", manifest)
        if report.get("result") != "PASS":
            raise ValueError("Original pre-upgrade financial verifier rejected captured history")
        shutil.copyfile(manifest, output / "pre-upgrade-manifest.json")

    # Copy evidence LOCALLY for the original downstream consumers. No ADB push
    # or file replacement on device is performed.
    for suffix in ("", "-wal", "-shm"):
        local = capture_dir / ("installed.db" + suffix)
        if local.exists():
            shutil.copyfile(local, output / ("pre-upgrade.db" + suffix))
    typed = p.snapshot(output / "pre-upgrade.db")
    p.compare(actual["snapshot"], typed)
    write_new(output / "pre-upgrade-data-result.json", report)
    (output / "upgrade-database-identity.txt").write_text(
        actual["identity"]["database_identity"] + "\n", encoding="utf-8")
    write_new(output / "initial-identity.json", initial)
    write_new(output / "fixture-receipt.json", receipt)
    result = {"result": "PASS", "scope": "NON_REPLACING_PREPARATION_PREREQUISITE_ONLY",
              "baseline": binding, "identity": actual["identity"],
              "original_protected_tables": 26, "typed_snapshot_tables": len(typed["tables"]),
              "expected_manifest_sha256": file_sha(output / "pre-upgrade-manifest.json"),
              "typed_snapshot_sha256": p.sha(typed),
              "seeder_provenance_independently_verified": False,
              "signer_verified": False, "signed_upgrade_acceptance": "NOT_ESTABLISHED"}
    write_new(output / "preparation-result.json", result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("record-initial", "prepare"):
        sub = commands.add_parser(name)
        sub.add_argument("--serial", required=True)
        sub.add_argument("--baseline-tag", required=True)
        sub.add_argument("--apk", type=Path, required=True)
        sub.add_argument("--output", type=Path, required=True)
        sub.add_argument("--confirm-synthetic-emulator", action="store_true")
        if name == "prepare":
            sub.add_argument("--initial", type=Path, required=True)
            sub.add_argument("--receipt", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "record-initial":
        result = record_initial(args.serial, args.baseline_tag, args.apk, args.output,
                                approved=args.confirm_synthetic_emulator)
    else:
        result = prepare(args.serial, args.baseline_tag, args.apk, args.initial, args.receipt,
                         args.output, approved=args.confirm_synthetic_emulator)
    print(p.canonical(result))


if __name__ == "__main__":
    main()
