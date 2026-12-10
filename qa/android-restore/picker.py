"""Choose a real Android document and verify the Flutter dialog before dismissal."""
import json
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

name, kind = sys.argv[1:]
out = Path('home-android-evidence')
seed = Path(name).stem
def adb(*args):
    return subprocess.check_output(['adb', *args], timeout=20).decode(errors='replace')


def tree():
    adb('shell', 'uiautomator', 'dump', '/sdcard/qa-restore-window.xml')
    data = adb('exec-out', 'cat', '/sdcard/qa-restore-window.xml')
    (out / ('last-' + name + '.xml')).write_text(data)
    return data, ET.fromstring(data)


def labels(n):
    return [n.get('text', ''), n.get('content-desc', '')]


def tap(n, parents, clickable=True):
    target = n
    while clickable and target.get('clickable') != 'true' and target in parents:
        target = parents[target]
    if not target.get('bounds'):
        target = n
    left, top, right, bottom = map(int, re.findall(r'-?\d+', target.get('bounds')))
    assert right > left and bottom > top
    adb('shell', 'input', 'tap', str((left + right) // 2), str((top + bottom) // 2))


def wait(select, limit):
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        try:
            data, root = tree()
        except (ET.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            time.sleep(.3)
            continue
        result = select(data, root, {n: p for p in root.iter() for n in p})
        if result:
            return result
        time.sleep(.3)
    raise AssertionError(f'{name}: expected screen missing; see last window dump')


opened = False
def select_file(data, root, parents):
    global opened
    nodes = list(root.iter('node'))
    if not any('documentsui' in n.get('package', '') for n in nodes):
        return False
    for n in nodes:
        if name in labels(n):
            (out / ('picker-' + name + '.xml')).write_text(data)
            tap(n, parents)
            return True
    if opened:
        drawer = next((n for n in nodes if 'Downloads' in labels(n) or 'عمليات التنزيل' in labels(n)), None)
        if drawer is not None:
            tap(drawer, parents)
            opened = False
    else:
        navigation = next((n for n in nodes if any(x.lower() in ('show roots','open navigation drawer','عرض الجذور')
                           for x in labels(n))), None)
        if navigation is not None:
            tap(navigation, parents)
            opened = True
    return False


def verify(data, root, parents):
    nodes = [n for n in root.iter('node') if n.get('package') == 'com.indexesstore.nasqo_pro_erp']
    visible = '\n'.join(v for n in nodes for v in labels(n))
    wanted = ['سعر الصرف في النسخة الاحتياطية غير صالح', 'دون تعديل البيانات'] if kind == 'reject' else ['استعادة قاعدة بيانات NASQO Android', name]
    if not all(s in visible for s in wanted):
        return False
    wanted_button = 'موافق' if kind == 'reject' else 'إلغاء'
    btn = next((n for n in nodes if any(wanted_button == s.strip() for s in labels(n))), None)
    if btn is None:
        return False
    (out / ('dialog-' + name + '.xml')).write_text(data)
    (out / ('dialog-' + name + '.json')).write_text(json.dumps({'filename':name, 'expected':wanted, 'action':wanted_button}, ensure_ascii=False))
    tap(btn, parents)
    return True


wait(select_file, 65)
wait(verify, 65)
