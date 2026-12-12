#!/usr/bin/env python3
"""Independent original-18 reference-to-current-contract guard.

Static evidence only: does not replace real Playwright tests or independent
reviewer acceptance. Reject missing original identity, missing mapped live
assertions, skipped tests and accidental empty test rewrites.
"""
import argparse
import json
import re
from pathlib import Path

TEST = re.compile(r'\btest\(\s*["\x27]([^"\x27]+)["\x27]\s*,')
BAD = re.compile(r'\btest\.(?:skip|fixme|only)\s*\(|(?:force\s*:\s*true)')
OPS = re.compile(r'\bverifyOP(\d\d)\s*\(')

def cases_in(source):
    found = []
    for match in TEST.finditer(source):
        end = source.find('\n});', match.end())
        if end == -1:
            raise AssertionError("Unterminated test block: " + match.group(1))
        found.append((match.group(1), source[match.start():end + 4]))
    return found

def verify(matrix, before, after):
    rows = matrix["cases"]
    assert len(rows) == 18 and len({r["id"] for r in rows}) == 18
    counts = {"ciVerified": 0, "independentClosed": 0}
    details = []
    for row in rows:
        name = row["id"]
        old_file = before / row["file"]
        new_file = after / row["file"]
        assert old_file.is_file() and new_file.is_file(), name + ": file absent"
        old_tests = cases_in(old_file.read_text(encoding="utf-8"))
        new_tests = cases_in(new_file.read_text(encoding="utf-8"))
        old = [body for title,body in old_tests if title == row["title"]]
        current = [body for title,body in new_tests if title == row["title"]]
        assert len(old) == 1 and len(current) == 1, name + ": historical title missing or duplicate"
        body = current[0]
        assert not BAD.search(body), name + ": skipped, focused-only, or forced operation"
        assert row["testStatus"] == "CI_VERIFIED" and row["independentAcceptance"] == "PENDING"
        assert row["closed"] is False, name + ": false independent acceptance"
        if name.startswith("mobile-runtime:"):
            assert "Original browser reference at " + name in new_file.read_text(encoding="utf-8"), name
            assert len(re.findall(r'\bexpect\s*\(', body)) >= 3, name + ": mobile assertions absent"
            assert "fixture=keyboard" in body or "flow" in body.lower(), name
        else:
            needle = 'type: "nasqo-original-case", description: "' + name + '"'
            assert needle in body, name + ": stable case annotation missing"
            mapped = set(row["coveredCurrentOperations"])
            executed = {"OP-" + x for x in OPS.findall(body)}
            assert mapped == executed, name + ": mapping diverged: " + repr((mapped, executed))
            assert re.search(r'\bprepare(?:Operational|Financial)Reference\s*\(',body), name + ": fixture missing"
            assert re.search(r'\bverifyBrowserNoPageErrors\s*\(',body), name + ": browser errors not checked"
        counts["ciVerified"] += 1
        details.append({"id":name,"historicalTitlePreserved":True,
          "originalBodyReplaced":old[0] != body,
          "requiredCurrentOperations":row["coveredCurrentOperations"],
          "identityGuard":"PASS","behavioralEquivalence":"REVIEW_REQUIRED",
          "independentAcceptance":"PENDING"})
    assert counts == {"ciVerified":18,"independentClosed":0}
    return {"source":matrix["sourceHead"],"originalCount":18,
      "originalHistoricalAssertionReplacements":sum(r["originalBodyReplaced"] for r in details),
      "identityAndMappedCoverage":counts,"noSkipsOrForcedClicks":True,
      "independentAcceptance":"PENDING","cases":details}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--matrix",required=True,type=Path)
    p.add_argument("--before",required=True,type=Path)
    p.add_argument("--after",required=True,type=Path)
    p.add_argument("--out",required=True,type=Path)
    a=p.parse_args()
    result=verify(json.loads(a.matrix.read_text()),a.before,a.after)
    a.out.parent.mkdir(parents=True,exist_ok=True)
    a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
    print("PASS original18 18/18 identity and mapped assertions; independent acceptance pending")
if __name__=="__main__":
    main()
