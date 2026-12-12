"""Reconcile candidate archives offline. Run next to the immutable host evidence.

Use verified-host/archives.json to authenticate against Actions metadata independently.
Invalid expectations are fatal. The financial pre-correction failures are deliberate.
"""
from collections import Counter
from pathlib import Path
import hashlib
import json
import zipfile
import sys

if not __debug__:
    sys.exit('Verification requires Python assertions enabled')

root = Path(__file__).resolve().parent / "verified-host"
source = "b1a0ee49db25993a79b18cfcde04da79216b1d27"
archives = {}
for entry in json.loads((root / "archives.json").read_text()):
    file = root / f"{entry['id']}.zip"
    assert "sha256:" + hashlib.sha256(file.read_bytes()).hexdigest() == entry["digest"]
    z = zipfile.ZipFile(file)
    assert z.testzip() is None
    if "source" in z.namelist():
        assert z.read("source").decode().strip() == source
    else:
        assert ("target " + source) in z.read("heads.txt").decode().splitlines()
    archives[entry["id"]] = z

web = archives[16620805778]
native = archives[16620331784]
fin = archives[16620596907]
for suite in (web, native, archives[16620571193], archives[16620082959], archives[16619957183], archives[16620635892]):
    codes = {n: int(suite.read(n)) for n in suite.namelist() if n.endswith(".exit")}
    assert codes and not any(codes.values()), codes
fails = {n for n in fin.namelist() if n.endswith(".exit") and int(fin.read(n))}
assert fails == {n + ".exit" for n in ("authority-before", "before-history-boundaries", "currency-before",
                                        "peer-before", "pre-residual", "rejected-erp-oracle",
                                        "rejected-fifth", "strengthened-before")}, fails
for name, count in (("third",21), ("historical",13), ("peer-after",17), ("authority-after",2),
                    ("existing-finance",47), ("fifth",15), ("history-boundaries",12)):
    output = fin.read(name+".log").decode()
    assert f"pass {count}\n" in output and "fail 0\n" in output and "skipped 0\n" in output
journals = json.loads(fin.read("historical-journals.json"))
assert len(journals) == 4 and all(r["integrity"] == "ok" and not r["foreignKeyErrors"] for r in journals)
assert [(r["mode"], r["journalCount"]) for r in journals if r["writer"] == "candidate"] == [
    ("first-return",1), ("consumed-return",0)]
summ = json.loads(web.read("built.log").splitlines()[-1])["summary"]
assert (summ["passed"],summ["failed"],summ["skipped"]) == (488,0,6)
assert b"Ran 45 tests" in web.read("python.log") and b"OK (skipped=1)" in web.read("python.log")
flutter = json.loads(native.read("named-results.json"))["cases"]
assert Counter(r["result"] for r in flutter) == {"success":192,"skipped":2}
assert set(r["file"] for r in flutter) == set(native.read("discovered-files.txt").decode().splitlines())
server = json.loads(archives[16620082959].read("server.json"))["results"]
assert [r["size"] for r in server] == [10000,50000,100000]
for row in server:
    assert row["original"]["sha256"] == row["restored"]["json"] == row["restored"]["sqlite"]
    print(row["size"], "server SHA-256", row["original"]["sha256"])
for size in (10000,50000,100000):
    d = json.loads(archives[16620571193].read(f"native-{size}.json"))
    assert d["rows"] == size and d["sourceSha256"] == d["restoredSha256"]
    assert d["source"] == d["destination"]
    assert d["destination"]["integrity"] == "ok"
    assert not d["destination"]["journalVarianceCount"] and not d["destination"]["foreignKeyViolations"]
    assert all("SEARCH" in q["plan"][0] for q in d["v11QuerySession"].values())
    print(size,"inventory minor",d["source"]["inventoryValueMinor"],"recovery ms",d["timings"]["restoreEmptyDestination"]["us"]/1000)
assert b"8 passed" in archives[16619957183].read("original.log")
assert b"4 passed" in archives[16620635892].read("modern.log")
print("Verified scoped host results",source, "archives",len(archives))
migrations = archives[16619948267]
assert int(migrations.read('exit')) == 0
events = [json.loads(line) for line in migrations.read('settings.jsonl').splitlines()]
completed = [e for e in events if e['type']=='testDone' and not e['hidden']]
assert len(completed) == 12 and all(e['result']=='success' and not e['skipped'] for e in completed)
print('Populated migration and restart cases',len(completed))
