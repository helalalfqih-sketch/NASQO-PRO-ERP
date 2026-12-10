"""Observe the original empty-catalog acceptance check on an isolated upgrade emulator."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import traceback
from xml.etree import ElementTree as ET

ROOT = Path.cwd()
sys.path.insert(0, str(ROOT))
from scripts import android_upgrade_scenarios as scenarios
from onboarding_control import dismiss_for_control

OUT = ROOT / "catalog-diagnostic"
CHECK = ROOT / "scripts/verify-android-catalog.py"


def write_json(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def observe_return(frame, event, arg):
    if event != "return" or frame.f_code.co_filename != str(CHECK):
        return
    state = frame.f_locals
    name = frame.f_code.co_name
    root = state.get("root")
    if root is None:
        return
    if name == "tap" and state.get("label") == "ملف الأصناف" and "n" in state:
        (OUT / "home-at-tap.xml").write_bytes(ET.tostring(root, encoding="utf-8"))
        write_json("catalog-tap.json", {"label": state["label"], "selected": state["n"].attrib,
                                        "bounds": state.get("bounds")})
    elif name == "capture" and state.get("stage") in ("empty", "empty-action"):
        (OUT / ("observed-" + state["stage"] + ".xml")).write_bytes(ET.tostring(root, encoding="utf-8"))


def inspect_empty():
    dismiss_for_control(scenarios.adb, OUT)
    previous_args = sys.argv
    previous_profile = sys.getprofile()
    failure = None
    try:
        sys.argv = [str(CHECK), "--verify-empty"]
        sys.setprofile(observe_return)
        runpy.run_path(str(CHECK), run_name="__main__")
    except SystemExit as exc:
        if exc.code not in (None, 0):
            failure = traceback.format_exc()
    except Exception:
        failure = traceback.format_exc()
    finally:
        sys.setprofile(previous_profile)
        sys.argv = previous_args
    if failure:
        (OUT / "original-failure.txt").write_text(failure)
    (OUT / "display.png").write_bytes(scenarios.adb("exec-out", "screencap", "-p"))
    scenarios.adb("shell", "uiautomator", "dump", "/sdcard/nasqo-empty-inspection.xml")
    xml = scenarios.adb("shell", "cat", "/sdcard/nasqo-empty-inspection.xml")
    (OUT / "display.xml").write_bytes(xml)
    labels = [n.get(k, "") for n in ET.fromstring(xml).iter("node") for k in ("text", "content-desc") if n.get(k)]
    windows = scenarios.adb("shell", "dumpsys", "window").decode(errors="replace")
    state = scenarios.snapshot_device()
    erp_keys = [row[0] for row in state.get("erp_state", [])]
    inventory_names = [[row[0], row[1]] for row in state.get("inventory_items", [])]
    result = {"originalCheckPassed": failure is None, "visibleLabels": list(dict.fromkeys(labels)),
              "package": scenarios.PACKAGE, "foreground": [l.strip() for l in windows.splitlines()
                                                         if "mCurrentFocus=" in l or "mFocusedApp=" in l],
              "inventoryRows": inventory_names, "stateKeys": erp_keys, "rowCounts": {k: len(v) for k, v in state.items()}}
    write_json("empty-observation.json", result)
    assert not inventory_names and not state.get("ledger_entries") and not state.get("stock_movements")
    if failure is None:
        assert all(any(text in label for label in labels) for text in ("لا توجد أصناف بعد", "إضافة أول صنف")), "Both original catalog controls must be visible"
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return failure is None


def main():
    assert os.environ.get("GITHUB_ACTIONS") == "true" and os.environ["NASQO_ANDROID_UPGRADE_DATA_CHECK"] == "true"
    assert scenarios.adb("get-serialno").decode().strip().startswith("emulator-")
    assert scenarios.adb("shell", "getprop", "ro.build.version.sdk").strip() == b"36"
    OUT.mkdir(exist_ok=True)
    observation = {"applicationSource": os.environ["APP_SOURCE"], "runnerSource": os.environ["GITHUB_SHA"],
                   "producerRun": 48609433671, "apkArtifact": 16436690338,
                   "apkSha256": os.environ["APK_SHA256"], "baseline": os.environ["PREVIOUS_RELEASE_TAG"]}
    write_json("provenance.json", observation)
    subprocess.run([sys.executable, "scripts/verify-android-navigation.py"], check=True)
    scenarios.stop()
    scenarios.adb("shell", "am", "start", "-W", "-n", scenarios.PACKAGE + "/.MainActivity")
    baseline = scenarios.snapshot_device()
    scenarios.adb("shell", "am", "start", "-W", "-n", scenarios.PACKAGE + "/.MainActivity")
    assert scenarios.check("verify-android-catalog.py", "--verify-preserved")
    assert scenarios.check("verify-android-crud.py", "--verify-denied")
    assert scenarios.snapshot_device() == baseline
    with tempfile.TemporaryDirectory(prefix="nasqo-observe-empty-") as tmp:
        fixture = Path(tmp) / "empty.db"
        scenarios.empty_fixture(scenarios.EVIDENCE / "post-upgrade.db", fixture)
        assert not any(scenarios.exact_snapshot(fixture).values())
        passed = scenarios.with_isolated_fixture(fixture, inspect_empty)
    assert scenarios.snapshot_device() == baseline
    write_json("protected-workspace.json", {"exactSnapshotRestored": True, "tableCount": len(baseline),
                                          "inputFixtureRows": 0, "originalCheckPassed": passed})
    if not passed:
        raise SystemExit("The unchanged empty-catalog assertion failed. See captured evidence.")


if __name__ == "__main__":
    main()
