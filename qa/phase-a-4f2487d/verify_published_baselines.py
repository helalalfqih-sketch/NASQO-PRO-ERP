"""Independently verify the five existing release assets using the frozen PR12 contract."""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from scripts.release_gates import (
    EXPECTED_PACKAGE,
    REQUIRED_BASELINE_TAGS,
    baseline_version_code,
    extract_badging_package_and_version,
    validate_authorized_cert_sha256,
    validate_baseline_apk_sha256,
)


# Public release identities recorded in the PR12 owner's handoff.
RELEASES = {
    "android-v1138": "24b199bff5bb065f5f4296d06dd4958a69b51e81ed1994fa07948617ad667350",
    "android-v1141": "79450f26a2e08424fbf109f6a4087756c1f4ec7419eafa701b4fcb8ebe33a361",
    "android-preview-v1170": "f242cfde445e0a2406cbeba4dde4c66340340cf0031270d25f0faa236d1aea37",
    "android-preview-v1187": "c9a90a9ad27fd029c868c7112489d2a82d8d974ad7b9c650a9f7254b7b74ac67",
    "android-preview-v1199": "848f8ffdee210d1c0ed04793479fa11ee07cda1a1fdedb558a7bc5b530b14d46",
}


def android_build_tools():
    root = Path(os.environ["ANDROID_HOME"]) / "build-tools"
    available = [
        path for path in root.iterdir()
        if re.fullmatch(r"\d+\.\d+\.\d+", path.name)
        and all((path / command).is_file() for command in ("aapt", "apksigner"))
    ]
    if not available:
        raise RuntimeError("Android APK verification tools are unavailable")
    return max(available, key=lambda path: tuple(map(int, path.name.split("."))))


def check_release(tag, expected_hash, tools_dir):
    repo = os.environ["GITHUB_REPOSITORY"]
    name = "NASQO-PRO-ERP-1.0.170.apk" if tag == "android-preview-v1170" else "NASQO-PRO-ERP.apk"
    metadata = json.loads(subprocess.check_output(["gh", "api", f"repos/{repo}/releases/tags/{tag}"]))
    matches = [asset for asset in metadata["assets"] if asset["name"] == name]
    if metadata["tag_name"] != tag or len(matches) != 1:
        raise ValueError(f"Expected exactly one matching release asset for {tag}")
    asset = matches[0]
    if asset.get("digest") != "sha256:" + expected_hash:
        raise ValueError(f"GitHub release metadata digest differs for {tag}")

    with tempfile.TemporaryDirectory(prefix="nasqo-published-baseline-") as directory:
        apk = Path(directory) / "published.apk"
        subprocess.run(["gh", "release", "download", tag, "--repo", repo,
                        "--pattern", name, "--output", str(apk)], check=True)
        if apk.stat().st_size != asset["size"]:
            raise ValueError(f"Downloaded byte length differs for {tag}")
        with apk.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        validate_baseline_apk_sha256(digest, expected_hash)
        cert = subprocess.check_output([tools_dir / "apksigner", "verify", "--print-certs", apk], text=True)
        manifest = subprocess.check_output([tools_dir / "aapt", "dump", "badging", apk], text=True)
        certificate = validate_authorized_cert_sha256(cert, label=tag)
        package, code = extract_badging_package_and_version(manifest)
        if package != EXPECTED_PACKAGE or code != baseline_version_code(tag):
            raise ValueError(f"Android manifest package or baseline version differs for {tag}")
    return {"package": package, "versionCode": code, "certSha256": certificate,
            "asset": name, "assetId": asset["id"], "sizeBytes": asset["size"], "sha256": digest, "tag": tag}


def main():
    if set(RELEASES) != REQUIRED_BASELINE_TAGS:
        raise ValueError("The frozen PR12 baseline set and requested release set differ")
    tools_dir = android_build_tools()
    report = {"policySource": os.environ["UPGRADE_SOURCE"], "evidenceSource": os.environ["GITHUB_SHA"],
              "androidBuildTools": tools_dir.name, "publishedBaselines": [], "errors": []}
    for tag, digest in RELEASES.items():
        try:
            report["publishedBaselines"].append(check_release(tag, digest, tools_dir))
            print(f"{tag}: verified")
        except (ValueError, AssertionError, subprocess.CalledProcessError, OSError) as exc:
            report["errors"].append({"tag": tag, "error": str(exc)})
            print(f"{tag}: {exc}", file=sys.stderr)
    Path("baseline-identities.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return int(bool(report["errors"]))


if __name__ == "__main__":
    sys.exit(main())
