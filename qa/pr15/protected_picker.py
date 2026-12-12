"""Use the stock system picker and both explicit backup/replacement approvals."""
import importlib.util
import io
import os
import base64
import xml.etree.ElementTree as ET
import subprocess
import time
import json
import re
import sys
from pathlib import Path

mode, name = sys.argv[1:]
assert os.environ.get('GITHUB_ACTIONS') == 'true' and not sys.flags.optimize
assert name == 'bkpqa.back' and mode in ('export','reject','recover')
# ADB's interactive shell forwards stdin. Read the entire key input before
# launching even a read-only ADB command and detach the inherited descriptor.
expected_size = 64 if mode == 'recover' else 32
pending_keys = io.BytesIO(sys.stdin.buffer.read(expected_size + 1))
assert pending_keys.getbuffer().nbytes == expected_size
with open(os.devnull, 'rb') as empty_input:
    os.dup2(empty_input.fileno(), sys.stdin.fileno())
spec = importlib.util.spec_from_file_location('picker', Path(__file__).resolve().parents[1] / 'android-restore/picker.py')
picker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(picker)
# The shared API 30 selector uses name, kind argv order while this wrapper
# receives mode, name. Bind the actual opaque fixture basename for searching.
picker.name, picker.kind = name, mode
adb, labels, tap, wait = picker.adb, picker.labels, picker.tap, picker.wait
out = picker.out
sdk = adb('shell', 'getprop', 'ro.build.version.sdk').strip()
assert sdk in ('30', '36')
assert re.fullmatch(r'emulator-\d+', adb('get-serialno').strip())
assert adb('shell', 'pm', 'path', 'com.indexesstore.nasqo_pro_erp').startswith('package:')
assert adb('shell', 'settings', 'get', 'global', 'wifi_on').strip() == '0'
package = 'com.indexesstore.nasqo_pro_erp'


def record(stage, data):
    # Never write the hierarchy, screenshots or recovery key to evidence.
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


last_save_state = None


def waiting_for_save(stage):
    # Only fixed stage names may leave the process. The key dialog is private.
    global last_save_state
    if last_save_state != stage:
        print(name, stage, flush=True)
        last_save_state = stage
    return False


def save_safety(data, root, parents):
    nodes = [n for n in root.iter('node') if 'documentsui' in n.get('package', '')]
    if not nodes:
        app_visible = any(n.get('package') == package for n in root.iter('node'))
        return waiting_for_save('waiting-in-app' if app_visible else 'waiting-for-documents')
    filename = next((v for n in nodes for v in labels(n) if re.fullmatch(r'nasqo-android-\d{4}-\d{2}-\d{2}\.encrypted\.back' if mode == 'export' else r'nasqo-before-restore-\d+\.encrypted\.back', v)), None)
    btn = next((n for n in nodes if n.get('enabled') == 'true' and
                any(s.strip().lower() in ('save', 'حفظ') for s in labels(n))), None)
    if not filename or btn is None:
        return waiting_for_save('waiting-for-encrypted-name' if not filename else 'waiting-for-save-button')
    bounds = [int(i) for i in re.findall(r'-?\d+', btn.get('bounds', ''))]
    if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
        record('safety-save', data)
        tap(btn, parents, clickable=False)
        return filename
    if sdk != '30' or btn.get('resource-id') != 'android:id/button1':
        return waiting_for_save('waiting-for-save-bounds')
    # AX reports [0,0][0,0] on API30 even when the footer is fully visible.
    # Ground the tap on this frame of the named Create Document activity.
    from save_button import save_bounds
    image = subprocess.check_output(['adb','exec-out','screencap','-p'],timeout=20)
    rect = save_bounds(io.BytesIO(image))
    if rect is None:
        return False
    left,top,right,bottom = rect
    record('safety-save', data)

    adb('shell','input','tap',str((left+right)//2),str((top+bottom)//2))
    return filename

assert adb('shell','run-as',package,'id').startswith('uid=')

# UIAutomator writes into a pseudoterminal here. No access trees are archived.
def memory_tree():
    data = adb('shell','-tt','uiautomator','dump','/dev/tty')
    start, end = data.find('<?xml'), data.rfind('</hierarchy>')
    if start < 0 or end < start:
        raise ET.ParseError('Waiting for accessibility hierarchy')
    root = ET.fromstring(data[start:end+len('</hierarchy>')])
    return '<redacted/>', root

picker.tree = memory_tree


def confirm_key():
    # Flutter can move the confirmation button while Android dismisses the IME.
    # Tap only after two stable observations and require the prompt to disappear.
    previous_bounds = None
    attempts = 0
    tapped = 0.0

    def submit(_, root, parents):
        nonlocal previous_bounds, attempts, tapped
        nodes = [n for n in root.iter('node') if n.get('package') == package]
        visible = [v for n in nodes for v in labels(n)]
        if any('المفتاح غير صالح' in v for v in visible):
            raise AssertionError('Invalid native recovery-key input')
        if not any('مفتاح استرداد النسخة' in v for v in visible):
            previous_bounds = None
            return attempts > 0 and bool(nodes or any(
                'documentsui' in n.get('package', '') for n in root.iter('node')))
        field = any(n.get('class') == 'android.widget.EditText' and n.get('password') == 'true' for n in nodes)
        buttons = [n for n in nodes if 'متابعة' in labels(n) and n.get('enabled') == 'true']
        if not field or len(buttons) != 1:
            previous_bounds = None
            return False
        btn = buttons[0]
        bounds = list(map(int, re.findall(r'-?\d+', btn.get('bounds', ''))))
        if len(bounds) != 4 or bounds[2] <= bounds[0] or bounds[3] <= bounds[1]:
            previous_bounds = None
            return False
        if bounds != previous_bounds:
            previous_bounds = bounds
            return False
        # Only the unadvanced key form may consume one extra tap. Never repeat
        # key entry, export, file selection or any replacement confirmation.
        if attempts >= 2 or time.monotonic() - tapped < 3:
            return False
        tap(btn, parents)
        attempts += 1
        tapped = time.monotonic()
        previous_bounds = None
        record('native-key-tap' if attempts == 1 else 'native-key-retap', None)
        return False

    wait(submit, 65)
    record('native-key-prompt-closed', None)


def enter_key():
    def focus(_,root,parents):
        nodes = [n for n in root.iter('node') if n.get('package')==package]
        if not any('مفتاح استرداد النسخة' in x for n in nodes for x in labels(n)):
            return False
        field = next((n for n in nodes if n.get('class')=='android.widget.EditText' and n.get('password')=='true'),None)
        if field is None:
            return False
        if field.get('focused')!='true':
            tap(field,parents,clickable=False)
            return False
        return True
    wait(focus,65)
    key = bytearray(32)
    start = pending_keys.tell()
    assert pending_keys.readinto(key) == 32
    pending_keys.getbuffer()[start:start+32] = bytes(32)
    assert len(key)==32
    try:
        encoded = base64.urlsafe_b64encode(key)
        assert re.fullmatch(rb'[A-Za-z0-9]{43}=',encoded)
        # Kept out of ADB arguments, exception text and traces.
        result = subprocess.run(['adb','shell','-T','read -r code; input text "$code"; input keyevent KEYCODE_EQUALS'],
            input=encoded[:-1]+b'\n',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=35)
        assert result.returncode==0
        del encoded
    finally:
        key[:]=bytes(len(key))
    time.sleep(.6)
    if 'true' in adb('shell','dumpsys input_method | grep -o "mInputShown=true" || true'):
        adb('shell','input','keyevent','KEYCODE_BACK')
    confirm_key()

if mode=='export':
    app_dialog('حماية النسخة الاحتياطية','حفظ نسخة مشفّرة','protected-export-requested')
    enter_key()
    name_saved=wait(save_safety,85)
    app_dialog('تم تصدير النسخة المشفّرة والتحقق منها','موافق','encrypted-export-confirmed')
    (out / 'protected-export-name.json').write_text(json.dumps(name_saved))
else:
    wait(picker.select_file if sdk=='30' else select_download,180)
    enter_key()
    if mode=='reject':
        app_dialog('مفتاح الاسترداد غير صحيح أو الملف تالف','موافق','wrong-key-rejected')
    else:
        app_dialog('استعادة قاعدة بيانات NASQO Android','استعادة','preview-confirmed',name)
        app_dialog('توجد بيانات عمل محلية','حفظ نسخة مشفّرة','protected-safety-requested')
        enter_key()
        name_saved=wait(save_safety,85)
        app_dialog('تأكيد استبدال قاعدة العمل','استبدال واستعادة','replacement-approved')
        app_dialog('تمت استعادة النسخة المحلية بنجاح','موافق','protected-restore-complete')
        (out / 'protected-safety-name.json').write_text(json.dumps(name_saved))

assert pending_keys.tell() == expected_size
pending_keys.close()
