"""Check redacted Android reports. Optionally authenticate original ZIPs in an external directory."""
from datetime import date, timedelta
from hashlib import sha256
import json
from pathlib import Path
import sys
from zipfile import ZipFile

if not __debug__:
    sys.exit("Enable assertions to check Android evidence")
root = Path(__file__).resolve().parent / "device"
app = "b1a0ee49db25993a79b18cfcde04da79216b1d27"
apk = "d9972e5719e9c0051244683a9ad3e2af39ee3f6124e80673f451471e6ac46624"
manifest = json.loads((root / "manifest.json").read_bytes())
assert len(manifest) == len({a["id"] for a in manifest}) == 15
reports = {}
for a in manifest:
    name = a["name"]
    assert name not in reports and a["head"] == app and a["apk"] == apk
    data = (root / (name + ".json")).read_bytes()
    assert sha256(data).hexdigest() == a["reportDigest"]
    d = reports[name] = json.loads(data)
    assert name.endswith("-" + str(d["sdk"]))
    if name.startswith("master-"):
        assert d["source"] == app and d.get("apk", d.get("apkSha256")) == apk
    else:
        # The two home reports run in the source workflow and do not embed a build hash.
        assert a["run"] == 48982630478
    if len(sys.argv) > 1:
        archive = Path(sys.argv[1]) / f"gh-{a['id']}.zip"
        assert a["digest"] == "sha256:" + sha256(archive.read_bytes()).hexdigest()
        with ZipFile(archive) as z:
            assert z.testzip() is None and z.read(a["entry"]) == data
            if name.startswith("master-"):
                assert z.read("apk.sha256").decode().split()[0] == apk
                assert int(z.read("apk-artifact-id.txt")) == 16620698146
                source = json.loads(z.read("source-run.json"))
                assert source["head_sha"] == app and source["id"] == 48982630478
                if "protected" not in name:
                    assert int(z.read("driver.exit")) == 0


def integrity(db):
    assert db.get("integrity", db.get("sqliteIntegrity")) == "ok" and db["foreignKeys"] == []


for sdk in ("30", "36"):
    def read(key):
        return reports[f"master-{key}-api-{sdk}"]

    home = reports[f"nasqo-home-android-{sdk}"]
    assert home["passed"] and home["offline"] and home["records"] == 2
    assert not home["productionDataTouched"] and home["widths"] == [320, 360, 412, 768]
    if sdk == "30":
        assert "webview, 83." in home["webview"]
    view = read("dimensions")
    assert view["passed"] and not view["failures"] and not view["errors"]
    assert [s["width"] for s in view["samples"]] == home["widths"]
    for s in view["samples"]:
        assert s["top"]["scrollTop"] == 0
        for pos in ("top", "bottom"):
            g = s[pos]
            assert g["innerWidth"] == s["width"]
            assert all(c["height"] >= 44 for c in g["controls"])
    lock = read("fiscal")
    integrity(lock)
    assert date.fromisoformat(lock["closed"]) - date.fromisoformat(lock["openUntil"]) == timedelta(days=1)
    assert lock["closedBaselines"] == 0 and lock["unchangedRejectedTables"] == 27
    assert lock["readyOnOpen"] == lock["openingCountAfterSecondRestart"] == 1
    assert lock["openInventoryValueMinor"] == lock["openingDebits"] == lock["openingCredits"] == 1000
    ui = read("period-screen")
    integrity(ui)
    assert ui["passed"] and ui["retainedInputs"] and ui["unchangedTables"] == 27
    assert (ui["controlAmount"], ui["attemptedAmount"], ui["persistedLedgerCount"]) == (12, 37, 1)
    assert ui["reply"]["ok"] is False and ui["reply"]["error"]["code"] == "VALIDATION_ERROR"
    assert ui["today"] == lock["closed"] and "فترة مالية مغلقة" in ui["message"]
    back = read("protected")
    integrity(back)
    assert back["wrongKeyRejected"] and back["unchangedRejectedTables"] == 27
    assert back["verifiedAesGcmCopies"] == 2 and back["businessStateUnchanged"]
    assert back["closedUntilDate"] == "2024-02-29" and back["amount"] == 12
    assert back["exportSha256"] != back["safetySha256"]
    sales = read("trading")
    integrity(sales)
    assert len(sales["documents"]) == 8 and len(sales["stock"]) == 6
    assert sales["preservedTables"] == 27 and "cumulative-excess" in sales["rejected"]
    assert sales["stock"]["sell-return"]["original"] == "sell"
    assert sales["stock"]["sell-return"]["cost"] == 900 and sales["avgCost"] == 11
    assert sales["stock"]["sell-cash"]["closing"] == 3300 and sales["quantity"] == 3
    legs = sales["postings"].values()
    assert [sum(col) for col in zip(*legs)] == sales["turnover"] == [31130, 31130]
    net = [d - c for d, c in legs]
    assert [sum(max(0, side * v) for v in net) for side in (1, -1)] == sales["closing"] == sales["displayed"] == [11070, 11070]
    fx = read("currency")
    integrity(fx["sqlite"])
    for key, expected in (("sar", 1000), ("usd", 200)):
        rows = [r for r in fx["sqlite"]["legs"] if r["currency"] == key]
        assert len(rows) == 2
        assert [sum(r[k] for r in rows) for k in ("debit_minor", "credit_minor")] == [expected] * 2
    assert sorted(row["totals"] for row in fx["results"]) == [[200, 200], [1000, 1000]]

admin = reports["master-admin-api-36"]
assert admin["created"] == 27 and admin["survivorsAfterRestart"] == 26
assert admin["staleRejected"] and admin["cancelled"] and admin["foreignKeyErrors"] == 0
print(app, "15 Android reports verified", "with original ZIPs" if len(sys.argv) > 1 else "from saved JSON")


# Resolve one stale screenshot pair without replacing the original observation.
paint = root.parent / "paint-16621750029"
for name, digest in {
    "dimensions.json": "52a5a256abba5115c490536344d6cd7cf0a856c72ccbcd443a0ebf7e22408a6f",
    "home-320.png": "8a58c3b65221a018433027fcfe9472b948bb1cdd28eb0c0a77be8d8cb17acfe4",
    "home-320-bottom.png": "cf111a76ca82ec63b32c81711a29cf336c19746f19a1b604d433a5c8c0222049",
}.items():
    assert sha256((paint / name).read_bytes()).hexdigest() == digest
visual = json.loads((paint / "dimensions.json").read_bytes())
assert visual["source"] == app and visual["apkSha256"] == apk and visual["passed"]
sample, = visual["samples"]
assert str(visual["sdk"]) == "36" and sample["width"] == 320
assert sample["top"]["scrollTop"] == 0 < sample["bottom"]["scrollTop"]
assert sample["top"]["head"]["top"] == sample["bottom"]["head"]["top"]
assert sample["top"]["foot"]["top"] == sample["bottom"]["foot"]["top"]
print("API 36 supplemental 320px evidence verified with two distinct captures")
