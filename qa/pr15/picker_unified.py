"""Use the stock system picker and both explicit backup/replacement approvals."""
import importlib.util
import io
import subprocess
import time
import json
import re
import sys
from pathlib import Path

name, mode = sys.argv[1:]
assert (name,mode) in {('fiscal-period.json','apply'),('qa-round3.back','native'),('qa-invalid.back','reject'),('native-export','export')}
spec = importlib.util.spec_from_file_location('picker', Path(__file__).resolve().parents[1] / 'android-restore/picker.py')
picker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(picker)
adb, labels, tap, wait = picker.adb, picker.labels, picker.tap, picker.wait
out = picker.out
sdk = adb('shell', 'getprop', 'ro.build.version.sdk').strip()
assert sdk in ('30', '36')
assert re.fullmatch(r'emulator-\d+', adb('get-serialno').strip())
assert adb('shell', 'pm', 'path', 'com.indexesstore.nasqo_pro_erp').startswith('package:')
assert adb('shell', 'settings', 'get', 'global', 'wifi_on').strip() == '0'
package = 'com.indexesstore.nasqo_pro_erp'


def record(stage, data):
    (out / (stage + '-' + name + '.xml')).write_text(data)
    print(name, stage, flush=True)


def app_dialog(title, button, stage, detail=''):
    def on_dialog(data, root, parents):
        nodes = [n for n in root.iter('node') if n.get('package') == package]
        visible = '\n'.join(v for n in nodes for v in labels(n))
        if title not in visible or detail not in visible:
            return False
        btn = next((n for n in nodes if button in labels(n) and n.get('enabled') == 'true'), None)
        if btn is None:
            return False
        record(stage, data)
        tap(btn, parents)
        return True
    wait(on_dialog, 55)


selection_started = False
last_tap = 0.0

def select_download(data, root, parents):
    global selection_started, last_tap
    nodes = [n for n in root.iter('node') if 'documentsui' in n.get('package', '')]
    if not nodes:
        return selection_started and any(n.get('package') == package for n in root.iter('node'))
    if time.monotonic() - last_tap < 1.4:
        return False
    def activate(n):
        global last_tap
        tap(n,parents,clickable=False)
        last_tap = time.monotonic()
    if selection_started:
        confirm = next((n for n in nodes if n.get('enabled') == 'true' and
                        any(s.strip().lower() in ('open','فتح') for s in labels(n))),None)
        if confirm is not None:
            activate(confirm)
            return False
    item = next((n for n in nodes if n.get('text') == name and n.get('enabled') == 'true'), None)
    if item is not None:
        record('picked',data)
        activate(item)
        selection_started = True
        return False
    drawer = next((n for n in nodes if n.get('resource-id', '').endswith(':id/roots_list')), None)
    if drawer is not None:
        dest = next((n for n in drawer.iter('node') if 'Downloads' in labels(n)), None)
        if dest is not None:
            activate(dest)
    else:
        nav = next((n for n in nodes if 'Show roots' in labels(n) or 'Open navigation drawer' in labels(n)), None)
        if nav is not None:
            activate(nav)
    return False


def save_safety(data, root, parents):
    nodes = [n for n in root.iter('node') if 'documentsui' in n.get('package', '')]
    filename = next((v for n in nodes for v in labels(n) if re.fullmatch(r'nasqo-android-\d{4}-\d{2}-\d{2}\.back' if mode == 'export' else r'nasqo-before-restore-\d+\.back', v)), None)
    btn = next((n for n in nodes if n.get('enabled') == 'true' and
                any(s.strip().lower() in ('save', 'حفظ') for s in labels(n))), None)
    if not filename or btn is None:
        return False
    bounds = [int(i) for i in re.findall(r'-?\d+', btn.get('bounds', ''))]
    if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
        record('safety-save', data)
        tap(btn, parents, clickable=False)
        return filename
    if sdk != '30' or btn.get('resource-id') != 'android:id/button1':
        return False
    # AX reports [0,0][0,0] on API30 even when the footer is fully visible.
    # Ground the tap on this frame of the named Create Document activity.
    from save_button import save_bounds
    image = subprocess.check_output(['adb','exec-out','screencap','-p'],timeout=20)
    rect = save_bounds(io.BytesIO(image))
    if rect is None:
        return False
    left,top,right,bottom = rect
    record('safety-save', data)
    (out / ('verified-save-' + name + '.png')).write_bytes(image)
    (out / ('verified-save-' + name + '.json')).write_text(json.dumps(rect))
    adb('shell','input','tap',str((left+right)//2),str((top+bottom)//2))
    return filename


if mode == 'export':
    exported_name = wait(save_safety, 85)
    app_dialog('تم تصدير الملف', 'موافق', 'native-exported')
    (out/'native-export-name.json').write_text(json.dumps(exported_name))
else:
    if sdk == '30':
        wait(picker.select_file, 160)
    else:
        wait(select_download, 100)
    if mode == 'reject':
        app_dialog('دون تعديل البيانات', 'موافق', 'invalid-rejected')
    else:
        if mode == 'native':
            app_dialog('استعادة قاعدة بيانات NASQO Android', 'استعادة', 'native-inspected', name)
        else:
            app_dialog('استعادة بيانات العمل', 'استعادة وبدء العمل', 'preview-approved', name)
        app_dialog('توجد بيانات عمل محلية', 'حفظ نسخة الأمان', 'protection-approved')
        safety_name = wait(save_safety, 70)
        (out / ('safety-name-' + name + '.json')).write_text(json.dumps(safety_name))
        app_dialog('تأكيد استبدال قاعدة العمل', 'استبدال واستعادة', 'replacement-approved')
        outcome = 'تمت استعادة النسخة المحلية بنجاح.' if mode == 'native' else 'تمت استعادة البيانات وتجهيز المخزون والحسابات.'
        app_dialog(outcome, 'موافق', 'restored')
