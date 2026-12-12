#!/usr/bin/env python3
"""Fail-closed reconciliation of the 18 original reference-browser failures.

Read GitHub Actions artifacts; never treat passing supplemental checks as permanent closure.
No production files, credentials, browser state or network APIs are used here.
"""
import argparse
import hashlib
import json
import pathlib
import re
import zipfile

SOURCE = "143820c42d76c07ad4543cadb0ade0a5d5e2b0b4"
ARTIFACTS = {
    "16626458800": "1465790a8f914c393ac73370bf66cd2af13fa03c1bc775f57dca51b59c206832",
    "16626711180": "b407a88d97ed8cd9e8ce4f0a482319fd6b12161651cc9d398c4cea6d20d6ff97",
    "16626151829": "bcdd80bcf8f8981d6df4f62e99e78bd12eae9a36e45c92d8474ace39f08e6483",
}
EXPECTED = {
    "design-qa:8": "failed",
    "third-reference-qa:29": "timedOut", "third-reference-qa:82": "timedOut",
    "fourth-reference-qa:33": "timedOut", "fourth-reference-qa:82": "timedOut",
    "fifth-reference-qa:31": "failed", "fifth-reference-qa:85": "timedOut",
    "sixth-reference-qa:81": "timedOut", "sixth-reference-qa:134": "timedOut",
    "seventh-reference-qa:65": "timedOut", "seventh-reference-qa:101": "timedOut",
    "seventh-reference-qa:192": "timedOut",
    "eighth-reference-qa:76": "timedOut", "eighth-reference-qa:122": "timedOut",
    "eighth-reference-qa:189": "timedOut",
    "mobile-runtime:100": "failed", "mobile-runtime:129": "timedOut",
    "mobile-runtime:216": "failed",
}


def specs(suites):
    for suite in suites:
        for spec in suite.get("specs", []):
            yield spec
        yield from specs(suite.get("suites", []))


def verify(artifacts, coverage):
    assert len(artifacts) == len(ARTIFACTS) == 3
    assert len(EXPECTED) == 18
    assert list(EXPECTED.values()).count("failed") == 4
    assert list(EXPECTED.values()).count("timedOut") == 14
    coverage_text = pathlib.Path(coverage).read_text(encoding="utf-8")
    found = {}
    provenance = []
    for path in artifacts:
        path = pathlib.Path(path)
        found_id = re.search(r"(166\d{8})", path.name)
        if not found_id or found_id.group(1) not in ARTIFACTS:
            raise ValueError("Unexpected artifact identity: " + str(path))
        artifact_id = found_id.group(1)
        actual_hash = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual_hash != ARTIFACTS[artifact_id]:
            raise ValueError("GitHub artifact SHA-256 mismatch: " + artifact_id)
        with zipfile.ZipFile(path) as archive:
            source = archive.read("source").decode("ascii").strip()
            if source != SOURCE:
                raise ValueError("Unverified source commit in " + artifact_id)
            browser = archive.read("browser").decode("utf-8").strip()
            if "Chrome" not in browser:
                raise ValueError("Browser identity missing in " + artifact_id)
            provenance.append({"artifactId": artifact_id, "sha256": actual_hash,
                               "source": source, "browser": browser})
            for name in archive.namelist():
                if not name.endswith(".json"):
                    continue
                try:
                    data = json.loads(archive.read(name))
                except (ValueError, UnicodeError):
                    continue
                if "suites" not in data or "stats" not in data:
                    continue
                file_name = pathlib.Path(name).stem
                for spec in specs(data["suites"]):
                    for test in spec.get("tests", []):
                        for result in test.get("results", []):
                            if result.get("status") in ("passed", "skipped", "interrupted"):
                                continue
                            key = f"{file_name}:{spec.get('line')}"
                            status = result.get("status")
                            if EXPECTED.get(key) != status:
                                raise ValueError(f"Unmapped or changed failure {key}: {status}")
                            if key in found:
                                raise ValueError("Duplicated failed case: " + key)
                            matching_row = next(
                                (line for line in coverage_text.splitlines()
                                 if line.startswith("| " + key + " |")), None)
                            if not matching_row:
                                raise ValueError("Missing authoritative coverage row: " + key)
                            error = result.get("error") or {}
                            message = re.sub(r"\x1b\[[0-9;]*m", "", error.get("message", ""))
                            found[key] = {
                                "case": key, "title": spec.get("title"), "result": status,
                                "referenceDisposition": "OPEN",
                                "firstError": message.splitlines()[0] if message else "No exception message",
                                "artId": artifact_id,
                                "supplementalContract": matching_row.split("|")[-2].strip(),
                                "acceptance": "PENDING_INDEPENDENT_EQUIVALENCE_AND_FINAL_SUITE",
                            }
    if set(found) != set(EXPECTED):
        raise ValueError("Missing or extra failures: " +
                         repr(sorted(set(EXPECTED) ^ set(found))))
    if len(provenance) != 3 or len({p["artifactId"] for p in provenance}) != 3:
        raise ValueError("Artifact completeness violation")
    return {
        "source": SOURCE, "artifacts": provenance, "totalOriginalFailures": 18,
        "failedAssertions": 4, "timeouts": 14, "permanentClosedByThisReport": 0,
        "note": "Original reference cases remain OPEN. Passing supplemental OP checks do not change original outcomes.",
        "cases": [found[k] for k in sorted(found)],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifacts", nargs=3, required=True)
    parser.add_argument("--coverage", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    report = verify(args.artifacts, args.coverage)
    target = pathlib.Path(args.output)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n",
                      encoding="utf-8")
    print("VERIFIED_REFERENCE_FAILURES=18 ASSERTIONS=4 TIMEOUTS=14 CLOSED=0")
    print("REPRODUCIBLE_BROWSER_ARTIFACTS=3")


if __name__ == "__main__":
    main()
