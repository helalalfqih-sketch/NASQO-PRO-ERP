"""Dismiss the observed first-run dialog through its visible close button on a QA emulator."""
import json
import re
import subprocess
import time
from xml.etree import ElementTree as ET

PACKAGE = "com.indexesstore.nasqo_pro_erp"
TITLE = "مرحبًا بك في نسقو برو"
CLOSE = "إغلاق التهيئة"


def named(node, label):
    return label in (node.get("text", "").strip(), node.get("content-desc", "").strip())


def first_run_dialogs(root):
    return [node for node in root.iter("node") if node.get("package") == PACKAGE
            and node.get("class") == "android.app.Dialog" and named(node, TITLE)]


def bounds(node):
    match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not match:
        raise AssertionError("Missing Android screen bounds")
    return tuple(map(int, match.groups()))


def close_target(root):
    dialogs = first_run_dialogs(root)
    if not dialogs:
        return None
    if len(dialogs) != 1:
        raise AssertionError("Ambiguous first-run dialog")
    dialog = dialogs[0]
    buttons = [node for node in dialog.iter("node") if node.get("package") == PACKAGE
               and node.get("class") == "android.widget.Button" and named(node, CLOSE)
               and node.get("clickable") == "true" and node.get("enabled") == "true"]
    if len(buttons) != 1:
        raise AssertionError("Expected one enabled first-run close button")
    left, top, right, bottom = bounds(buttons[0])
    dl, dt, dr, db = bounds(dialog)
    if not (dl <= left < right <= dr and dt <= top < bottom <= db):
        raise AssertionError("Close control is outside its dialog")
    return ((left + right) // 2, (top + bottom) // 2)


def wait_for_tree(adb, predicate):
    deadline = time.monotonic() + 55
    while time.monotonic() < deadline:
        try:
            adb("shell", "uiautomator", "dump", "/sdcard/nasqo-wizard-observe.xml")
            xml = adb("shell", "cat", "/sdcard/nasqo-wizard-observe.xml")
            root = ET.fromstring(xml)
        except (subprocess.SubprocessError, ET.ParseError):
            time.sleep(0.5)
            continue
        if predicate(root):
            return root, xml
        time.sleep(0.5)
    raise AssertionError("Observed UI did not reach the required first-run state")


def dismiss_for_control(adb, out):
    # The positive control requires the causal condition observed in both failed archives.
    root, opening_xml = wait_for_tree(adb, first_run_dialogs)
    (out / "wizard-before.xml").write_bytes(opening_xml)
    (out / "wizard-before.png").write_bytes(adb("exec-out", "screencap", "-p"))
    x, y = close_target(root)
    adb("shell", "input", "tap", str(x), str(y))

    def home_is_exposed(tree):
        any_dialog = any(n.get("package") == PACKAGE and n.get("class") == "android.app.Dialog"
                         for n in tree.iter("node"))
        nav = any(named(n, "الشريط السفلي للشاشة الرئيسية") for n in tree.iter("node"))
        return nav and not any_dialog and not any(named(n, "إغلاق معالج البداية") for n in tree.iter("node"))

    _, closed_xml = wait_for_tree(adb, home_is_exposed)
    (out / "wizard-closed.xml").write_bytes(closed_xml)
    (out / "wizard-closed.png").write_bytes(adb("exec-out", "screencap", "-p"))
    (out / "wizard-control.json").write_text(json.dumps({"recognizedTitle": TITLE, "button": CLOSE,
                                                       "tap": [x, y], "closed": True},
                                                      ensure_ascii=False, indent=2) + "\n")
