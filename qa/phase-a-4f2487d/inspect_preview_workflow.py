"""Reconstruct and inspect a single conflicted workflow without checking out or running it."""

import argparse
from pathlib import Path
import subprocess

APPLICATION = "4f2487da193850c78eb4fec896b9bf01a061feba"
UPGRADE = "f0d00d810e07c5b966ddc1293fbc06bda574d04e"
BASE = "c00e594f22ef7aa10e7333d92f85e25bcafa0e9e"
WORKFLOW = ".github/workflows/flutter-hybrid-preview.yml"
RESOLVED = "d12b5be94ffdf6f29b7c25871c8495f09a8a501b"
DISPATCH = "github.event_name == 'workflow_dispatch' && inputs.signed_candidate == true"
PREVIEW = ("github.ref == 'refs/heads/dev/offline-first-android-phase2' && "
           "github.event_name != 'pull_request' && vars.NASQO_ANDROID_PREVIEW_PUBLISH == 'true'")


def git(*arguments):
    return subprocess.check_output(["git", *arguments], text=True)


def check(output):
    if git("merge-base", APPLICATION, UPGRADE).strip() != BASE:
        raise ValueError("Input ancestry changed")
    merge = subprocess.run(["git", "merge-tree", "--write-tree", "--name-only", "--no-messages",
                            APPLICATION, UPGRADE], text=True, capture_output=True)
    lines = merge.stdout.splitlines()
    if merge.returncode != 1 or lines[1:] != [WORKFLOW]:
        raise ValueError("Expected one workflow conflict")
    text = git("show", f"{lines[0]}:{WORKFLOW}")
    prefix, conflict = text.split(f"<<<<<<< {APPLICATION}\n")
    home, remainder = conflict.split("  publish-preview:\n", 1)
    _, suffix = remainder.split(f"=======\n>>>>>>> {UPGRADE}\n")
    resolved = prefix + home + suffix
    original = output / "workflow-merge.yml"
    original.write_bytes(resolved.encode())
    if git("hash-object", str(original)).strip() != RESOLVED:
        raise ValueError("Conflict resolution does not match the independently verified Git blob")

    # Produce an inert variant for Antigravity's review. Only the two existing
    # signing and artifact-upload predicates may change in this simulation.
    old = f"if: (({PREVIEW}) || ({DISPATCH}))"
    if resolved.count(old) != 2:
        raise ValueError("Expected the same preview predicate on exactly two steps")
    for step in ("Build signed versioned APK", "Upload signed APK candidate"):
        if f"- name: {step}\n        {old}" not in resolved:
            raise ValueError(f"Different guard on {step}")
    guarded = resolved.replace(old, f"if: {DISPATCH}")
    if "vars.NASQO_ANDROID_PREVIEW_PUBLISH" in guarded:
        raise ValueError("Unexpected remaining preview-variable reference")
    variant = output / "workflow-dispatch-only.yml"
    variant.write_bytes(guarded.encode())
    print("merge-base", BASE)
    print("conflicting-path", WORKFLOW)
    print("current-resolution", RESOLVED)
    print("simulated-dispatch-only-blob", git("hash-object", str(variant)).strip())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    check(args.output)
