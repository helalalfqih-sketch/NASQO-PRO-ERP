#!/usr/bin/env python3
"""Resolve and deduplicate the signed-upgrade baseline release matrix.

Includes supported historical versions (1138, 1141, 1170, 1187, 1199),
plus independently resolved latest stable and latest prerelease tags.
Identical APK artifacts (by SHA-256) are deduplicated while preserving the
highest-priority tag (latest stable first, then latest prerelease, then
historical tags).
"""
import argparse
import json
import subprocess
from typing import Dict, List, Optional, Tuple


HISTORICAL_TAGS = [
    "android-v1138",
    "android-v1141",
    "android-preview-v1170",
    "android-preview-v1187",
    "android-preview-v1199",
]


def _gh_json(args: List[str]) -> object:
    out = subprocess.check_output(["gh", *args], text=True)
    return json.loads(out)


def _fetch_release_apk_info(tag: str) -> Optional[Tuple[str, str]]:
    """Return (apk_asset_name, sha256_or_fallback) for a release tag."""
    info = _gh_json(["release", "view", tag, "--json", "assets"])
    assets = info.get("assets", []) if isinstance(info, dict) else []

    apk_asset = next((a for a in assets if a.get("name") == "NASQO-PRO-ERP.apk"), None)
    if not apk_asset:
        apk_asset = next(
            (a for a in assets if str(a.get("name", "")).startswith("NASQO-PRO-ERP") and str(a.get("name", "")).endswith(".apk")),
            None,
        )
    if not apk_asset:
        return None
    apk_name = str(apk_asset["name"])

    sha_asset = next((a for a in assets if a.get("name") == "NASQO-PRO-ERP.apk.sha256"), None)
    if sha_asset:
        raw = subprocess.check_output(
            ["gh", "release", "download", tag, "--pattern", "NASQO-PRO-ERP.apk.sha256", "--output", "-"],
            text=True,
        ).strip()
        if raw:
            return apk_name, raw.split()[0].lower()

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
                    return apk_name, parts[0].lower()

    return apk_name, f"size:{apk_asset.get('size', '')}:{tag}"


def build_matrix(candidates: List[Dict[str, object]]) -> List[Dict[str, object]]:
    """Deduplicate candidate entries by artifact digest while preserving order."""
    seen_digests: Dict[str, Dict[str, object]] = {}
    result: List[Dict[str, object]] = []
    for entry in candidates:
        digest = str(entry.get("sha256") or "")
        tag = str(entry["baseline_tag"])
        apk_name = str(entry.get("apk_name") or "NASQO-PRO-ERP.apk")
        key = digest if digest else f"tag:{tag}"
        if key in seen_digests:
            existing = seen_digests[key]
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
        seen_digests[key] = item
        result.append(item)
    return result


def resolve_from_github() -> List[Dict[str, object]]:
    stable = _gh_json(["release", "list", "--exclude-drafts", "--exclude-pre-releases", "--limit", "1", "--json", "tagName"])
    releases = _gh_json(["release", "list", "--exclude-drafts", "--limit", "30", "--json", "tagName,isPrerelease"])

    latest_stable = stable[0]["tagName"] if stable else None
    latest_prerelease = next((r["tagName"] for r in releases if r.get("isPrerelease")), None)

    ordered_tags: List[Tuple[str, bool]] = []
    if latest_stable:
        ordered_tags.append((latest_stable, True))
    if latest_prerelease:
        ordered_tags.append((latest_prerelease, False))
    for tag in HISTORICAL_TAGS:
        ordered_tags.append((tag, False))

    candidates: List[Dict[str, object]] = []
    for tag, full_acc in ordered_tags:
        resolved = _fetch_release_apk_info(tag)
        if not resolved:
            continue
        apk_name, sha = resolved
        candidates.append({
            "baseline_tag": tag,
            "apk_name": apk_name,
            "sha256": sha,
            "run_full_acceptance": full_acc,
        })
    return build_matrix(candidates)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--github", action="store_true", help="Resolve live releases via gh CLI")
    args = parser.parse_args()
    if args.github:
        matrix = resolve_from_github()
        print(json.dumps(matrix))


if __name__ == "__main__":
    main()
