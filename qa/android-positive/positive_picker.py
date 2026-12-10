"""Use the stock system picker and both explicit backup/replacement approvals."""
import importlib.util
import json
import re
import sys
from pathlib import Path

name, mode = sys.argv[1:]
assert name in ('qa-small.back', 'qa-small.sqlite') and mode == 'apply'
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


def select_download(data, root, parents):
    # The original Android 36 evidence used Downloads' exact labelled item.
    nodes = [n for n in root.iter('node') if 'documentsui' in n.get('package', '')]
    item = next((n for n in nodes if n.get('text') == name and n.get('enabled') == 'true'), None)
    if item is not None:
        record('picked', data)
        tap(item, parents)
        return True
    drawer = next((n for n in nodes if n.get('resource-id', '').endswith(':id/roots_list')), None)
    if drawer is not None:
        dest = next((n for n in drawer.iter('node') if 'Downloads' in labels(n)), None)
        if dest is not None:
            tap(dest, parents)
    else:
        nav = next((n for n in nodes if 'Show roots' in labels(n) or 'Open navigation drawer' in labels(n)), None)
        if nav is not None:
            tap(nav, parents)
    return False


if sdk == '30':
    wait(picker.select_file, 160)
else:
    wait(select_download, 100)
app_dialog('استعادة قاعدة بيانات NASQO Android', 'استعادة', 'preview-approved', name)
app_dialog('توجد بيانات عمل محلية', 'حفظ نسخة الأمان', 'protection-approved')


def save_safety(data, root, parents):
    nodes = [n for n in root.iter('node') if 'documentsui' in n.get('package', '')]
    filename = next((v for n in nodes for v in labels(n) if re.fullmatch(r'nasqo-before-restore-\d+\.back', v)), None)
    btn = next((n for n in nodes if n.get('enabled') == 'true' and
                any(s.strip().lower() in ('save', 'حفظ') for s in labels(n))), None)
    if not filename or btn is None:
        return False
    record('safety-save', data)
    tap(btn, parents)
    return filename


safety_name = wait(save_safety, 70)
(out / ('safety-name-' + name + '.json')).write_text(json.dumps(safety_name))
app_dialog('تأكيد استبدال قاعدة العمل', 'استبدال واستعادة', 'replacement-approved')
app_dialog('تمت استعادة النسخة المحلية بنجاح.', 'موافق', 'restored')
