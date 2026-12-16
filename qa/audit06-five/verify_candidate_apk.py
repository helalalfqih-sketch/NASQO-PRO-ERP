"""Verify candidate APK binary, AndroidManifest identity, Dart kernel, and bundled Web assets."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

EXPECTED_PKG = "com.indexesstore.nasqo_pro_erp"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def find_sdk_tool(name: str) -> str | None:
    android_home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if not android_home:
        return None
    root = Path(android_home)
    candidates = [
        root / "cmdline-tools" / "latest" / "bin" / name,
        *sorted((root / "build-tools").glob(f"*/{name}"), reverse=True),
    ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return None


def inspect_apk_manifest(apk: Path) -> dict[str, str]:
    apkanalyzer = find_sdk_tool("apkanalyzer")
    if apkanalyzer:
        xml = subprocess.check_output([apkanalyzer, "manifest", "print", str(apk)], text=True, timeout=60)
        pkg_match = re.search(r'package="([^"]+)"', xml)
        assert pkg_match and pkg_match.group(1) == EXPECTED_PKG, f"Unexpected package: {xml[:400]}"
        assert ".MainActivity" in xml, "MainActivity missing from APK AndroidManifest.xml"
        return {"tool": "apkanalyzer", "package": EXPECTED_PKG, "manifestXmlSha256": sha256_bytes(xml.encode())}
    aapt2 = find_sdk_tool("aapt2")
    if aapt2:
        badging = subprocess.check_output([aapt2, "dump", "badging", str(apk)], text=True, timeout=60)
        assert f"name='{EXPECTED_PKG}'" in badging, f"Unexpected package badging: {badging[:400]}"
        return {"tool": "aapt2", "package": EXPECTED_PKG, "badgingSha256": sha256_bytes(badging.encode())}
    raise RuntimeError("Neither apkanalyzer nor aapt2 was found under ANDROID_HOME")


def verify(apk_path: Path, out_dir: Path, source_sha: str) -> dict[str, object]:
    assert apk_path.is_file(), f"Missing candidate APK: {apk_path}"
    manifest_path = Path("dist/hybrid/hybrid-manifest.json")
    flutter_manifest_path = Path("flutter_app/assets/web/hybrid-manifest.json")
    assert manifest_path.is_file(), f"Missing {manifest_path}"
    assert flutter_manifest_path.is_file(), f"Missing {flutter_manifest_path}"

    manifest_raw = manifest_path.read_bytes()
    assert manifest_raw == flutter_manifest_path.read_bytes(), "flutter_app/assets/web out of sync with dist/hybrid"
    manifest = json.loads(manifest_raw.decode("utf-8"))
    assert manifest.get("offlineReady") is True
    assert manifest.get("mockHostStripped") is True

    apk_bytes = apk_path.read_bytes()
    apk_sha256 = sha256_bytes(apk_bytes)
    manifest_info = inspect_apk_manifest(apk_path)

    apk_hybrid_manifest = None
    web_assets: dict[str, str] = {}
    with zipfile.ZipFile(apk_path, "r") as zf:
        names = set(zf.namelist())
        for req in [
            "AndroidManifest.xml",
            "classes.dex",
            "assets/flutter_assets/kernel_blob.bin",
            "assets/flutter_assets/assets/web/hybrid-manifest.json",
            "assets/flutter_assets/assets/web/index.html",
        ]:
            assert req in names, f"Missing required candidate APK entry: {req}"
            assert zf.getinfo(req).file_size > 0, f"Empty candidate APK entry: {req}"

        apk_hybrid_manifest = zf.read("assets/flutter_assets/assets/web/hybrid-manifest.json")
        apk_manifest_obj = json.loads(apk_hybrid_manifest.decode("utf-8"))
        # Compare deterministic build contents (`files` list), ignoring `builtAtIso`
        # so downstream verification jobs rebuilding dist/hybrid still validate every asset byte-for-byte.
        assert apk_manifest_obj.get("files") == manifest.get("files"), (
            "APK hybrid-manifest.json file list differs from candidate Web build"
        )

        for entry in manifest["files"]:
            rel = str(entry["path"]).lstrip("/")
            expected_hash = str(entry["sha256"])
            disk_hash = sha256_bytes((Path("dist/hybrid") / rel).read_bytes())
            assert disk_hash == expected_hash, f"Disk asset hash mismatch for {rel}"
            apk_entry_path = f"assets/flutter_assets/assets/web/{rel}"
            assert apk_entry_path in names, f"Missing Web asset inside APK: {apk_entry_path}"
            apk_entry_hash = sha256_bytes(zf.read(apk_entry_path))
            assert apk_entry_hash == expected_hash, f"APK asset hash mismatch for {rel}: {apk_entry_hash} != {expected_hash}"
            web_assets[rel] = apk_entry_hash

        kernel_sha256 = sha256_bytes(zf.read("assets/flutter_assets/kernel_blob.bin"))
        classes_dex_sha256 = sha256_bytes(zf.read("classes.dex"))
        android_manifest_bin_sha256 = sha256_bytes(zf.read("AndroidManifest.xml"))

    record: dict[str, object] = {
        "sourceSha": source_sha,
        "apkPath": str(apk_path),
        "apkSha256": apk_sha256,
        "apkSizeBytes": len(apk_bytes),
        "package": EXPECTED_PKG,
        "hybridManifestSha256": sha256_bytes(apk_hybrid_manifest),
        "kernelBlobSha256": kernel_sha256,
        "classesDexSha256": classes_dex_sha256,
        "androidManifestBinarySha256": android_manifest_bin_sha256,
        "manifestInspection": manifest_info,
        "webAssets": web_assets,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    if (out_dir / "apk-manifest-verification.json").is_file() and (out_dir / "SHA256SUMS").is_file():
        existing = json.loads((out_dir / "apk-manifest-verification.json").read_text())
        assert existing["hybridManifestSha256"] == record["hybridManifestSha256"], (
            "Downloaded APK hybrid-manifest.json digest mismatch"
        )
    (out_dir / "source.sha").write_text(source_sha + "\n")
    (out_dir / "SHA256SUMS").write_text(f"{apk_sha256}  app-debug.apk\n")
    (out_dir / "apk-manifest-verification.json").write_text(json.dumps(record, indent=2) + "\n")
    return record


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apk", default="flutter_app/build/app/outputs/flutter-apk/app-debug.apk")
    parser.add_argument("--out", default="candidate")
    parser.add_argument("--verify-existing", default="")
    args = parser.parse_args()

    head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if args.verify_existing:
        cand_dir = Path(args.verify_existing)
        assert (cand_dir / "source.sha").read_text().strip() == head, "Downloaded APK source.sha != HEAD"
        expected_apk_sha = (cand_dir / "SHA256SUMS").read_text().strip().split()[0]
        record = verify(cand_dir / "app-debug.apk", cand_dir, head)
        assert record["apkSha256"] == expected_apk_sha, "Downloaded APK SHA256 mismatch"
        print(f"Verified existing candidate APK {expected_apk_sha} for {head} ({len(record['webAssets'])} web assets)")
    else:
        record = verify(Path(args.apk), Path(args.out), head)
        apk_target = Path(args.out) / "app-debug.apk"
        if Path(args.apk).resolve() != apk_target.resolve():
            apk_target.write_bytes(Path(args.apk).read_bytes())
        print(f"Verified built candidate APK {record['apkSha256']} for {head} ({len(record['webAssets'])} web assets)")


if __name__ == "__main__":
    main()
