"""Apply the reviewed presentation-only handoff in a disposable checkout."""
import json
import pathlib
import subprocess
import sys

def git(*args):
    return subprocess.check_output(["git", *args]).decode().strip()

root = pathlib.Path(git("rev-parse", "--show-toplevel"))
manifest = json.loads((root / "qa/v71-ui-feedback/feedback-replacements.json").read_text(encoding="utf-8"))
assert manifest["path"] == "src/Prototype.tsx"
subprocess.run(["git", "merge-base", "--is-ancestor", manifest["source_sha"], "HEAD"], check=True)
path = root / manifest["path"]
original = path.read_text(encoding="utf-8")
assert git("hash-object", str(path)) == manifest["source_blob"], "owner source advanced; do not apply"
assert git("diff", "--", manifest["path"]) == "", "dirty owner source; do not apply"
assert git("diff", "--cached", "--", manifest["path"]) == "", "staged owner source; do not apply"
new = original
for change in manifest["changes"]:
    assert new.count(change["before"]) == change["count"], f"anchor mismatch: {change['before'][:90]}"
    new = new.replace(change["before"], change["after"])
assert new != original
assert len(manifest["changes"]) == 39
assert sum(change["count"] for change in manifest["changes"]) == 44
if "--check" in sys.argv:
    print("PASS: 39 exact replacements / 44 sites; no files written")
else:
    path.write_text(new, encoding="utf-8")
    print("PASS: applied 44 presentation feedback sites; candidate blob", git("hash-object", str(path)))
