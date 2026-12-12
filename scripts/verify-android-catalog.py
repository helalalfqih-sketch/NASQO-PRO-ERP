#!/usr/bin/env python3
"""Create one synthetic card on the isolated CI emulator, without a warehouse."""
import argparse
import json
import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = 'com.indexesstore.nasqo_pro_erp'
FIRST_RUN_TITLE = 'مرحبًا بك في نسقو برو'
FIRST_RUN_CLOSE = 'إغلاق التهيئة'
FIRST_RUN_WIZARD_CLOSE = 'إغلاق معالج البداية'
HOME_NAV_LABEL = 'الشريط السفلي للشاشة الرئيسية'
HOME_ADMIN_LABEL = 'الإدارة'


def named(node, label):
    return label in (node.get('text', '').strip(), node.get('content-desc', '').strip())


def first_run_dialogs(root):
    return [
        node for node in root.iter('node')
        if node.get('package') == PACKAGE
        and node.get('class') == 'android.app.Dialog'
        and named(node, FIRST_RUN_TITLE)
    ]


def parse_bounds(node):
    match = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
    if not match:
        raise AssertionError('Missing Android screen bounds')
    return tuple(map(int, match.groups()))


def first_run_close_target(root):
    dialogs = first_run_dialogs(root)
    if not dialogs:
        return None
    if len(dialogs) != 1:
        raise AssertionError('Ambiguous first-run dialog')
    dialog = dialogs[0]
    buttons = [
        node for node in dialog.iter('node')
        if node.get('package') == PACKAGE
        and node.get('class') == 'android.widget.Button'
        and named(node, FIRST_RUN_CLOSE)
        and node.get('clickable') == 'true'
        and node.get('enabled') == 'true'
    ]
    if len(buttons) != 1:
        raise AssertionError('Expected one enabled first-run close button')
    left, top, right, bottom = parse_bounds(buttons[0])
    dl, dt, dr, db = parse_bounds(dialog)
    if not (dl <= left < right <= dr and dt <= top < bottom <= db):
        raise AssertionError('Close control is outside its dialog')
    return ((left + right) // 2, (top + bottom) // 2)


def is_unobscured_home(root):
    any_dialog = any(
        node.get('package') == PACKAGE and node.get('class') == 'android.app.Dialog'
        for node in root.iter('node')
    )
    has_nav = any(named(node, HOME_NAV_LABEL) for node in root.iter('node'))
    has_admin = any(named(node, HOME_ADMIN_LABEL) for node in root.iter('node'))
    has_wizard_close = any(named(node, FIRST_RUN_WIZARD_CLOSE) for node in root.iter('node'))
    return has_nav and has_admin and not any_dialog and not has_wizard_close


def save_failure_evidence(out, read_fn, screencap_fn, last_root=None):
    try:
        root = read_fn()
    except Exception:
        root = last_root
    if root is not None:
        try:
            (out / 'catalog-failure.xml').write_bytes(ET.tostring(root, encoding='utf-8'))
        except Exception:
            pass
    try:
        (out / 'catalog-failure.png').write_bytes(screencap_fn())
    except Exception:
        pass


def main(argv=None):
    from android_runtime_acceptance import PURCHASE, home_invoice_action
    assert os.environ.get('GITHUB_ACTIONS') == 'true', 'CI synthetic emulator only'
    out = Path('upgrade-evidence')
    package = PACKAGE
    name = 'NASQO-Synthetic-Card'

    def adb(*args):
        return subprocess.run(['adb', *args], check=True, capture_output=True, timeout=25).stdout

    assert adb('get-serialno').decode().strip().startswith('emulator-'), 'Never target a physical phone'
    size = [int(x) for x in re.findall(r'(\d+)x(\d+)', adb('shell', 'wm', 'size').decode())[-1]]
    last_root = [None]

    def read():
        for _ in range(5):
            try:
                adb('shell', 'uiautomator', 'dump', '/sdcard/nasqo-catalog.xml')
                root = ET.fromstring(adb('shell', 'cat', '/sdcard/nasqo-catalog.xml'))
                last_root[0] = root
                return root
            except (subprocess.SubprocessError, ET.ParseError):
                time.sleep(1)
        raise AssertionError('Android accessibility tree unavailable')

    def labels(root):
        return [' '.join(n.get(k, '') for k in ('text', 'content-desc', 'hint')) for n in root.iter('node')]

    def capture(stage, required, absent='', ready=None):
        for _ in range(15):
            root = read()
            values = labels(root)
            if (any(required in x for x in values) and not (absent and any(absent in x for x in values))
                    and (ready is None or ready(root))):
                (out / f'catalog-{stage}.xml').write_bytes(ET.tostring(root, encoding='utf-8'))
                (out / f'catalog-{stage}.png').write_bytes(adb('exec-out', 'screencap', '-p'))
                return root
            time.sleep(1)
        raise AssertionError('Catalog did not reach ' + stage)

    def tap(label, field=False, scroll=False):
        for _ in range(10 if scroll else 3):
            root = read()
            for n in root.iter('node'):
                text = ' '.join(n.get(k, '') for k in ('text', 'content-desc', 'hint'))
                if (field and n.get('class') != 'android.widget.EditText') or label.replace('إ', 'ا').replace('أ', 'ا') not in text.replace('إ', 'ا').replace('أ', 'ا'):
                    continue
                bounds = [int(x) for x in re.findall(r'\d+', n.get('bounds', ''))]
                if len(bounds) == 4 and 0 <= bounds[0] < bounds[2] <= size[0] and 0 <= bounds[1] < bounds[3] <= size[1]:
                    adb('shell', 'input', 'tap', str((bounds[0] + bounds[2]) // 2), str((bounds[1] + bounds[3]) // 2))
                    return
            if scroll:
                adb('shell', 'input', 'swipe', str(size[0] // 2), str(size[1] * 3 // 4), str(size[0] // 2), str(size[1] // 3), '400')
            else:
                time.sleep(1)
        raise AssertionError('Visible control missing: ' + label)

    def dismiss_first_run_dialog_if_visible(root):
        target = first_run_close_target(root)
        if target is None:
            return False
        (out / 'catalog-empty-wizard-before.xml').write_bytes(ET.tostring(root, encoding='utf-8'))
        (out / 'catalog-empty-wizard-before.png').write_bytes(adb('exec-out', 'screencap', '-p'))
        x, y = target
        adb('shell', 'input', 'tap', str(x), str(y))
        for _ in range(40):
            after = read()
            if is_unobscured_home(after):
                (out / 'catalog-empty-wizard-closed.xml').write_bytes(ET.tostring(after, encoding='utf-8'))
                (out / 'catalog-empty-wizard-closed.png').write_bytes(adb('exec-out', 'screencap', '-p'))
                (out / 'catalog-empty-wizard-control.json').write_text(json.dumps({
                    'recognizedTitle': FIRST_RUN_TITLE,
                    'button': FIRST_RUN_CLOSE,
                    'tap': [x, y],
                    'closed': True,
                }, ensure_ascii=False, indent=2) + '\n')
                return True
            time.sleep(0.5)
        raise AssertionError('First-run dialog did not close to unobscured Home')

    def open_catalog(stage):
        home = capture(stage, 'الإدارة', ready=home_invoice_action)
        if home_invoice_action(home) == PURCHASE:
            tap('فتح القائمة')
        tap('ملف الأصناف', scroll=True)

    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--verify-preserved', action='store_true')
    modes.add_argument('--verify-empty', action='store_true')
    modes.add_argument('--local-crud', action='store_true')
    args = parser.parse_args(argv)

    try:
        # Navigation is restored across process restarts; return through visible Back.
        # Startup may expose neither Home nor Back until the WebView is ready.
        for _ in range(30):
            root = read()
            if args.verify_empty and first_run_dialogs(root):
                dismiss_first_run_dialog_if_visible(root)
                break
            visible_labels = {n.get(k, '').strip() for n in root.iter('node') for k in ('text', 'content-desc')}
            if args.verify_empty:
                if is_unobscured_home(root):
                    break
            elif HOME_NAV_LABEL in visible_labels and HOME_ADMIN_LABEL in visible_labels:
                break
            if 'رجوع' in visible_labels:
                tap('رجوع')
            time.sleep(0.5)
        else:
            raise AssertionError('Home did not become visible after startup/Back')

        open_catalog('start')
        if args.verify_preserved:
            manifest = json.loads((out / 'pre-upgrade-manifest.json').read_text())
            expected = {row['name'] for row in manifest['canonicalRecords']['inventory_items']}
            assert len(expected) == 4, 'Expected four distinct preserved synthetic labels'
            observed = set()
            for _ in range(8):
                root = read()
                visible = labels(root)
                observed.update(item for item in expected if any(item in text for text in visible))
                assert not any('لا توجد أصناف بعد' in text for text in visible), 'Upgraded catalog falsely rendered empty'
                if observed == expected:
                    (out / 'catalog-preserved.xml').write_bytes(ET.tostring(root, encoding='utf-8'))
                    (out / 'catalog-preserved.png').write_bytes(adb('exec-out', 'screencap', '-p'))
                    break
                adb('shell', 'input', 'swipe', str(size[0] // 2), str(size[1] * 3 // 4), str(size[0] // 2), str(size[1] // 3), '400')
                time.sleep(0.5)
            assert observed == expected, f'Preserved catalog missing: {sorted(expected - observed)}'
            (out / 'catalog-preservation-result.json').write_text(json.dumps({
                'result': 'PASS', 'observedItems': sorted(observed), 'mutationAttempted': False
            }, indent=2) + '\n')
            return
        if args.verify_empty:
            capture('empty', 'لا توجد أصناف بعد')
            capture('empty-action', 'إضافة أول صنف')
            (out / 'catalog-empty-result.json').write_text(json.dumps({
                'result': 'PASS', 'scenario': 'isolated-empty-catalog'
            }, indent=2) + '\n')
            return
        if args.local_crud:
            tap('صنف جديد')
        else:
            capture('empty', 'لا توجد أصناف بعد')
            tap('إضافة أول صنف')
        capture('form', 'إضافة صنف جديد')
        tap('اسم الصنف', field=True)
        adb('shell', 'input', 'text', name)
        capture('entered', name)
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
        tap('حفظ', scroll=True)
        capture('saved', name, 'إضافة صنف جديد')
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
        capture('home', 'الإدارة', ready=home_invoice_action)
        adb('shell', 'am', 'force-stop', package)
        adb('shell', 'am', 'start', '-W', '-n', package + '/.MainActivity')
        open_catalog('reopened')
        capture('persisted', name, 'إضافة صنف جديد')
        (out / 'catalog-result.json').write_text(json.dumps({
            'result': 'PASS', 'sdk': adb('shell', 'getprop', 'ro.build.version.sdk').decode().strip(),
            'checks': ['open catalog in local-only fixture', 'enter synthetic card', 'save without creating a warehouse', 'card visible after process restart'],
            'scope': 'Real Android WebView and SQLite on isolated CI emulator. No financial posting or private data. Screenshots require separate visual review.'
        }, indent=2) + '\n')
    except Exception:
        save_failure_evidence(out, read, lambda: adb('exec-out', 'screencap', '-p'), last_root=last_root[0])
        raise


if __name__ == '__main__':
    main()
