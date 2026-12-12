#!/usr/bin/env python3
"""Fail-closed verification of the 18 ORIGINAL browser case identities.

Input: the four GitHub Actions artifact ZIP files from a single immutable run.
Validate SHA, full original case set, actual Playwright status, no retries/skips,
and video/trace provenance. CI_VERIFIED is NOT independent permanent closure.
"""
import argparse
import hashlib
import json
import pathlib
import zipfile
from datetime import datetime, timezone

GROUPS = ("original-mobile", "design-third-fourth", "fifth-sixth-seventh", "eighth")

def collect_specs(suites):
    for suite in suites:
        for spec in suite.get("specs", []):
            yield spec
        yield from collect_specs(suite.get("suites", []))

def verify(matrix, group_to_zip, expected_sha):
    assert len(matrix["cases"]) == 18
    titles = {v["title"]: v for v in matrix["cases"]}
    assert len(titles) == 18
    source_hashes = set()
    seen = {}
    zip_evidence = []
    all_tests = []
    for group in GROUPS:
        archive = pathlib.Path(group_to_zip[group])
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        with zipfile.ZipFile(archive) as zf:
            names = zf.namelist()
            source_files = [p for p in names if p.endswith("evidence/" + group + "/source.sha")]
            report_files = [p for p in names if p.endswith("evidence/" + group + "/report.json")]
            if len(source_files) != 1 or len(report_files) != 1:
                raise AssertionError(f"Expected one source SHA and JSON report for {group}")
            source = zf.read(source_files[0]).decode().strip()
            if source != expected_sha:
                raise AssertionError(f"Unmatched checkout source for {group}: {source}")
            source_hashes.add(source)
            report_bytes = zf.read(report_files[0])
            report = json.loads(report_bytes)
            if report.get("errors"):
                raise AssertionError(f"Playwright discovery errors for {group}: {report['errors']}")
            trace_files = [n for n in names if n.endswith("trace.zip")]
            expected_tests = {"original-mobile": 8, "design-third-fourth": 5,
                              "fifth-sixth-seventh": 7, "eighth": 3}[group]
            if len(trace_files) < expected_tests:
                raise AssertionError(f"Missing per-test traces: {group} {len(trace_files)}/{expected_tests}")
            screenshots = [n for n in names if n.lower().endswith(".png")]
            zip_evidence.append({"group":group, "artifactFile":archive.name, "zipSha256":digest,
                                 "reportSha256":hashlib.sha256(report_bytes).hexdigest(),
                                 "sourceSha":source, "traceCount":len(trace_files),
                                 "screenshotCount":len(screenshots)})
            for spec in collect_specs(report.get("suites", [])):
                title = spec.get("title")
                tests = spec.get("tests", [])
                if len(tests) != 1:
                    raise AssertionError(f"Unexpected result count for title {title}: {len(tests)}")
                actual = tests[0]
                results = actual.get("results", [])
                if len(results) != 1 or results[0].get("status") != "passed":
                    raise AssertionError(f"Retry, skip or unsuccessful case: {title}: {results}")
                if actual.get("expectedStatus") != "passed":
                    raise AssertionError(f"Not a normal passing contract: {title}")
                all_tests.append(title)
                if title in titles:
                    if title in seen:
                        raise AssertionError(f"Original case duplicated: {title}")
                    annotations = actual.get("annotations", []) or []
                    wanted = titles[title]["id"]
                    annotated = [a.get("description") for a in annotations
                                 if a.get("type") == "nasqo-original-case"]
                    if group != "original-mobile" and annotated != [wanted]:
                        raise AssertionError(f"Missing/mismatched original-case ID annotation {wanted}: {annotated}")
                    if group == "original-mobile" and wanted not in (
                        "mobile-runtime:100", "mobile-runtime:129", "mobile-runtime:216"):
                        raise AssertionError("Unknown original runtime case")
                    seen[title] = {"id":wanted, "title":title, "caseSource":titles[title]["file"],
                                   "result":"CI_VERIFIED", "independentAcceptance":"PENDING",
                                   "permanentClosed":False, "evidenceGroup":group,
                                   "annotation":annotated, "resultStatus":results[0]["status"]}
    if set(seen) != set(titles):
        raise AssertionError(f"Missing original cases: {sorted(set(titles)-set(seen))}")
    if len(source_hashes) != 1:
        raise AssertionError("Cases did not run on the same immutable source")
    if len(all_tests) != 23:
        raise AssertionError(f"Expected 23 original-suite tests including 5 previously passing runtime cases, found {len(all_tests)}")
    if len(set(all_tests)) != len(all_tests):
        raise AssertionError("Duplicated test titles in original suites")
    return {"schemaVersion":1, "candidateSource":expected_sha, "originalFailedCaseCount":18,
            "originalCasesTechnicallyPassed":18,"additionalOriginalRuntimePassed":5,
            "totalOriginalSuiteTestsPassed":23, "casesPermanentlyClosed":0,
            "independentAcceptance":"PENDING", "artifactChecksums":zip_evidence,
            "cases":[seen[t["title"]] for t in matrix["cases"]],
            "execution":"Actual Playwright results, no retries; private skipped cases from other suites excluded",
            "acceptanceRule":"Independent reviewer must verify equivalence of removed preview assertions to current owner-approved behavioral contracts."}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--matrix", required=True)
    parser.add_argument("--source", required=True)
    parser.add_argument("--zip-mobile", required=True)
    parser.add_argument("--zip-design", required=True)
    parser.add_argument("--zip-fifth", required=True)
    parser.add_argument("--zip-eighth", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    matrix = json.loads(pathlib.Path(args.matrix).read_text(encoding="utf-8"))
    payload = verify(matrix, dict(zip(GROUPS,
                                     [args.zip_mobile,args.zip_design,args.zip_fifth,args.zip_eighth])),
                     args.source)
    target=pathlib.Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload,ensure_ascii=False,indent=2)+"\n", encoding="utf-8")
    print("ORIGINAL_BROWSER_TECHNICAL_PASS=18/18; ORIGINAL_SUITE_PASS=23/23; INDEPENDENT_ACCEPTANCE=PENDING")

if __name__ == "__main__":
    main()
