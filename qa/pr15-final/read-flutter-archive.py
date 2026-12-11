"""Read flutter test --machine output, which also carries VM event arrays."""
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

root = Path(sys.argv[1])
log = root / "flutter.jsonl"
events = []
for line in log.read_text().splitlines():
    if line.strip():
        payload = json.loads(line)
        if isinstance(payload, dict):
            events.append(payload)
assert events[-1]["type"] == "done" and events[-1]["success"]
assert (root / "flutter.exit").read_text().strip() == "0"
files = set((root / "discovered-files.txt").read_text().splitlines())
suites = {e["suite"]["id"]: e["suite"]["path"].split("/flutter_app/")[-1] for e in events if e.get("type") == "suite"}
assert set(suites.values()) == files
started = {e["test"]["id"]: e["test"] for e in events if e.get("type") == "testStart"}
finished = {e["testID"]: e for e in events if e.get("type") == "testDone"}
assert started.keys() == finished.keys()
cases = []
for idx, outcome in finished.items():
    if outcome["hidden"] and outcome["result"] == "success":
        continue
    case = started[idx]
    cases.append({"file": suites[case["suiteID"]], "name": case["name"],
                  "status": "skipped" if outcome["skipped"] else outcome["result"],
                  "reason": case["metadata"]["skipReason"]})
counts = Counter(case["status"] for case in cases)
result = {"sha": "90ea4ce4037eae0f155065643e4ae58021c02e58", "artifact": 16556862625,
          "sourceJsonlSha256": hashlib.sha256(log.read_bytes()).hexdigest(),
          "sourceExit": 0, "discoveredFiles": len(files), "counts": counts, "cases": cases}
Path(sys.argv[2]).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
print(result["sourceJsonlSha256"], len(files), counts)
print(*(case for case in cases if case["status"] != "success"), sep="\n")
assert counts == {"success": 160, "skipped": 2}
