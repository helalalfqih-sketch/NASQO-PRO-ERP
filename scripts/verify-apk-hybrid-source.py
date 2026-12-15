#!/usr/bin/env python3
"""Verify that a generated debug APK embeds the exact offline React bundle under test.

Read-only verification: never installs, signs, replaces data or publishes.
"""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import sys
from zipfile import ZipFile


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("Usage: verify-apk-hybrid-source.py APP_DEBUG_APK BUNDLE_MANIFEST")
    apk = Path(sys.argv[1])
    manifest_path = Path(sys.argv[2])
    manifest_bytes = manifest_path.read_bytes()
    manifest = json.loads(manifest_bytes)
    if not isinstance(manifest.get("files"), list) or not manifest["files"]:
        raise AssertionError("No manifest-declared React files")
    if manifest.get("offlineReady") is not True or manifest.get("mockHostStripped") is not True:
        raise AssertionError("Candidate hybrid manifest lacks required offline/mock guard")
    if manifest.get("bridgeChannel") != "NasqoHome":
        raise AssertionError("Wrong Android WebView bridge identity")
    apk_digest = digest(apk.read_bytes())
    count = 0
    total = 0
    with ZipFile(apk) as archive:
        embedded = [
            name for name in archive.namelist()
            if name.endswith("assets/web/hybrid-manifest.json")
        ]
        if len(embedded) != 1:
            raise AssertionError(
                f"Expected one embedded hybrid-manifest.json, found {len(embedded)}"
            )
        embedded_manifest = embedded[0]
        if archive.read(embedded_manifest) != manifest_bytes:
            raise AssertionError("APK manifest differs from the candidate checkout")
        root = embedded_manifest[: -len("hybrid-manifest.json")]
        for entry in manifest["files"]:
            if not isinstance(entry, dict) or not isinstance(entry.get("path"), str):
                raise AssertionError("Invalid hybrid manifest entry")
            relative = PurePosixPath(entry["path"])
            if relative.is_absolute() or ".." in relative.parts or not relative.parts:
                raise AssertionError("Unsafe manifest path")
            name = root + relative.as_posix()
            if name not in archive.namelist():
                raise AssertionError(f"APK does not embed candidate file: {relative}")
            data = archive.read(name)
            if digest(data) != entry.get("sha256"):
                raise AssertionError(f"Candidate JS/HTML digest mismatch: {relative}")
            count += 1
            total += len(data)
        if not any(x["path"] == "index.html" for x in manifest["files"]):
            raise AssertionError("Hybrid entry document absent from candidate manifest")
    print(json.dumps({
        "candidateGitHubSha": os.environ.get("GITHUB_SHA", ""),
        "apkSha256": apk_digest,
        "manifestSha256": digest(manifest_bytes),
        "embeddedFileCount": count,
        "embeddedBytes": total,
        "comparison": "EXACT",
        "platform": "Android debug APK containing offline React WebView assets",
        "signedUpgradeAcceptance": False,
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
