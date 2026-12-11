#!/usr/bin/env python3
"""Resolve and deduplicate the signed-upgrade baseline release matrix.

Includes supported historical versions (1138, 1141, 1170, 1187, 1199),
plus independently resolved latest stable and latest prerelease tags.
Requires a valid 64-hex SHA-256 digest for every baseline APK and
deduplicates identical APK artifacts while preserving aliases.
"""
import argparse
import json
import re
import subprocess
from typing import Dict, List, Optional, Tuple


HISTORICAL_TAGS = [
    "android-v1138",
    "android-v1141",
    "android-preview-v1170",
    "android-preview-v1187",
    "android-preview-v1199",
]
REQUIRED_BASELINE_TAGS = set(HISTORICAL_TAGS)
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


def _gh_json(args: List[str]) -> object:
    out = subprocess.check_output(["gh", *args], text=True)
    return json.loads(out)


def _validate_sha256(digest: str, context: str) -> str:
    clean = digest.strip().lower()
    if not SHA256_RE.fullmatch(clean):
        raise AssertionError(f"Missing or malformed SHA-256 digest for {context}: {digest!r}")
    return clean


def _fetch_release_apk_info(tag: str) -> Tuple[str, str]:
    """Return (apk_asset_name, validated_sha256) for a release tag."""
    info = _gh_json(["release", "view", tag, "--json", "assets"])
    assets = info.get("assets", []) if isinstance(info, dict) else []

    apk_asset = next((a for a in assets if a.get("name") == "NASQO-PRO-ERP.apk"), None)
    if not apk_asset:
        apk_asset = next(
            (
                a
                for a in assets
                if str(a.get("name", "")).startswith("NASQO-PRO-ERP")
                and str(a.get("name", "")).endswith(".apk")
            ),
            None,
        )
    if not apk_asset:
        raise AssertionError(f"Missing APK asset in release {tag}")
    apk_name = str(apk_asset["name"])

    sha_asset = next((a for a in assets if a.get("name") == "NASQO-PRO-ERP.apk.sha256"), None)
    if sha_asset:
        raw = subprocess.check_output(
            ["gh", "release", "download", tag, "--pattern", "NASQO-PRO-ERP.apk.sha256", "--output", "-"],
            text=True,
        ).strip()
        if raw:
            return apk_name, _validate_sha256(raw.split()[0], f"{tag}/{apk_name}")

    sums_asset = next((a for a in assets if a.get("name") == "SHA256SUMS.txt"), None)
    if sums_asset:
        raw = subprocess.check_output(
            ["gh", "release", "download", tag, "--pattern", "SHA256SUMS.txt", "--output", "-"],
            text=True,
        )
        for line in raw.splitlines():
            parts = line.strip().split()
            if len(parts) >= 2 and parts[1].lstrip("*").endswith(".apk"):
                if parts[1].lstrip("*") == apk_name or apk_name == "NASQO-PRO-ERP.apk":
                    return apk_name, _validate_sha256(parts[0], f"{tag}/{apk_name}")

    raise AssertionError(f"Missing SHA-256 manifest for {tag}/{apk_name}")


def build_matrix(candidates: List[Dict[str, object]]) -> List[Dict[str, object]]:
    """Deduplicate candidate entries by validated SHA-256 digest while preserving order."""
    seen_digests: Dict[str, Dict[str, object]] = {}
    result: List[Dict[str, object]] = []
    for entry in candidates:
        tag = str(entry["baseline_tag"])
        digest = _validate_sha256(str(entry.get("sha256") or ""), tag)
        apk_name = str(entry.get("apk_name") or "NASQO-PRO-ERP.apk")
        if digest in seen_digests:
            existing = seen_digests[digest]
            aliases = existing.setdefault("aliases", [])
            if tag not in aliases and tag != existing["baseline_tag"]:
                aliases.append(tag)
            if entry.get("run_full_acceptance"):
                existing["run_full_acceptance"] = True
            continue
        item = {
            "baseline_tag": tag,
            "apk_name": apk_name,
            "sha256": digest,
            "run_full_acceptance": bool(entry.get("run_full_acceptance", False)),
            "aliases": [],
        }
        seen_digests[digest] = item
        result.append(item)
    return result


def resolve_latest_tags() -> List[str]:
    stable = _gh_json(["release", "list", "--exclude-drafts", "--exclude-pre-releases", "--limit", "1", "--json", "tagName"])
    releases = _gh_json(["release", "list", "--exclude-drafts", "--limit", "30", "--json", "tagName,isPrerelease"])
    latest_stable = stable[0]["tagName"] if stable else None
    latest_prerelease = next((r["tagName"] for r in releases if r.get("isPrerelease")), None)
    if not latest_stable or not latest_prerelease:
        raise AssertionError("Missing latest stable or prerelease for mandatory purchase acceptance")
    return [latest_stable, latest_prerelease]


def resolve_from_github() -> List[Dict[str, object]]:
    latest_stable, latest_prerelease = resolve_latest_tags()
    ordered_tags: List[Tuple[str, bool]] = [(latest_stable, True), (latest_prerelease, True)]
    for tag in HISTORICAL_TAGS:
        ordered_tags.append((tag, False))

    candidates: List[Dict[str, object]] = []
    for tag, full_acc in ordered_tags:
        apk_name, sha = _fetch_release_apk_info(tag)
        candidates.append({
            "baseline_tag": tag,
            "apk_name": apk_name,
            "sha256": sha,
            "run_full_acceptance": full_acc,
        })
    matrix = build_matrix(candidates)
    covered = set()
    for item in matrix:
        covered.add(str(item["baseline_tag"]))
        covered.update(str(a) for a in item.get("aliases", []))
    missing = REQUIRED_BASELINE_TAGS - covered
    if missing:
        raise AssertionError(f"Missing mandatory baseline versions in matrix: {sorted(missing)}")
    return matrix


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--github", action="store_true", help="Resolve live releases via gh CLI")
    parser.add_argument("--latest-tags", action="store_true", help="Resolve mandatory purchase baselines independently")
    args = parser.parse_args()
    if args.latest_tags:
        print(json.dumps(resolve_latest_tags()))
    elif args.github:
        matrix = resolve_from_github()
        print(json.dumps(matrix))


if __name__ == "__main__":
    main()
