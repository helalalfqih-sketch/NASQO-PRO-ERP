#!/usr/bin/env python3
"""Real signed-release UI posting, using ONLY a generated synthetic CI database.

The default isolated scenario seeds a pending-cost fixture. --migrated reads
the actual upgraded SQLite file and performs no file writes on the emulator.
Both scenarios submit their purchase through Android UI only.
Never run against a physical phone, private backup, or a developer's workspace.
"""
import hashlib
import json
import os
import re
import runpy
import sqlite3
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from android_runtime_acceptance import (
    LEGACY_INVOICE, PURCHASE, home_invoice_action, migrated_purchase_stage,
    purchase_dialog, supplier_name, validate_operational_home, visible_control,
)

if not __debug__ or os.environ.get('GITHUB_ACTIONS') != 'true':
    raise RuntimeError('Isolated CI with assertions enabled only')
if sys.argv[1:] not in ([], ['--migrated']):
    raise ValueError('Expected no arguments or --migrated')
migrated = bool(sys.argv[1:])
if migrated:
    assert os.environ.get('NASQO_ANDROID_UPGRADE_DATA_CHECK') == 'true'
    assert os.environ.get('NASQO_ANDROID_MIGRATED_PURCHASE') == 'true'
prefix = 'migrated-' if migrated else ''
out = Path('upgrade-evidence')
package = 'com.indexesstore.nasqo_pro_erp'
dbpath = '/data/user/0/'+package+'/databases/nasqo_pro_erp.db'

def records(db, table):
    return [dict(r) for r in db.execute('SELECT * FROM '+table+' ORDER BY rowid')]

if not migrated:
    fixture = Path('synthetic-fixture/nasqo-pending-qa.db')
    source = sqlite3.connect(f'file:{fixture}?mode=ro', uri=True)
    source.row_factory = sqlite3.Row

    assert [(r['name'], r['quantity'], r['avgCost']) for r in records(source, 'inventory_items')] == [
        ('QA Pending A', 3, 0), ('QA Pending B', 5, 0)]
    assert not records(source, 'journal_entries') and not records(source, 'stock_movements')
    assert all(r['name'].startswith('QA ') or str(r['note']).startswith('nasqo:system:') for r in records(source, 'accounts'))

def adb(*args):
    return subprocess.run(['adb', *args], check=True, capture_output=True, timeout=30).stdout

assert adb('get-serialno').decode().strip().startswith('emulator-')
assert adb('shell', 'getprop', 'ro.build.version.sdk').decode().strip() == '36'
size = [int(x) for x in re.findall(r'(\d+)x(\d+)', adb('shell', 'wm', 'size').decode())[-1]]

def read():
    for _ in range(5):
        try:
            adb('shell', 'uiautomator', 'dump', '/sdcard/nasqo-purchase.xml')
            return ET.fromstring(adb('shell', 'cat', '/sdcard/nasqo-purchase.xml'))
        except (subprocess.SubprocessError, ET.ParseError):
            time.sleep(1)
    raise AssertionError('Android accessibility tree unavailable')

def text(n):
    return ' '.join(n.get(k, '') for k in ('text', 'content-desc', 'hint'))

def capture(stage, required, absent='', ready=None):
    print('Purchase stage:', stage, flush=True)
    validate_invoice = migrated and stage in ('supplier', 'selected-B', 'priced')
    for _ in range(12):
        root = read()
        labels = [text(n) for n in root.iter('node')]
        if validate_invoice and not migrated_purchase_stage(root, stage):
            time.sleep(1)
            continue
        if any(required in x for x in labels) and not (absent and any(absent in x for x in labels)) and (ready is None or ready(root)):
            (out/f'{prefix}purchase-{stage}.xml').write_bytes(ET.tostring(root, encoding='utf-8'))
            (out/f'{prefix}purchase-{stage}.png').write_bytes(adb('exec-out', 'screencap', '-p'))
            return root
        time.sleep(1)
    raise AssertionError('Purchase did not reach '+stage)

def selected_line_ready(root, name):
    search = [n for n in root.iter('node') if n.get('class') == 'android.widget.EditText' and n.get('hint') == 'بحث عن صنف أو باركود']
    line = [n for n in root.iter('node') if n.get('class') == 'android.widget.EditText' and n.get('text') == name and n.get('hint', '').startswith('اسم الصنف للسطر')]
    return len(search) == 1 and not search[0].get('text') and len(line) == 1

def open_purchase(home):
    action = home_invoice_action(home)
    assert action, 'Home invoice actions unavailable'
    tap(action, clickable=True, exact_label=True)
    if action == LEGACY_INVOICE:
        capture('invoice-open', 'فاتورة')
        tap(PURCHASE)
    else:
        capture('invoice-open', 'فاتورة شراء جديدة')


def confirm_saved():
    """Exercise the visible receipt check once if SQLite's acknowledgement was lost.

    This control reads the original document ID; it must never resend a posting.
    Durable assertions below still require exactly one invoice and two movements.
    """
    for _ in range(20):
        root = read()
        labels = [text(n) for n in root.iter('node')]
        if home_invoice_action(root):
            capture('saved', 'الإدارة', ready=home_invoice_action)
            return False
        if any('التحقق من نتيجة الحفظ' in value for value in labels):
            capture('acknowledgement-pending', 'التحقق من نتيجة الحفظ')
            tap('التحقق من نتيجة الحفظ')
            capture('saved', 'الإدارة', ready=home_invoice_action)
            return True
        time.sleep(1)
    raise AssertionError('Purchase save was not acknowledged or available for receipt verification')

def ime_visible():
    return 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method').decode('utf-8', 'replace')


def wait_for_settled_dialog(root):
    """Ensure Chromium accessibility bounds match the rendered WebView after IME hide.

    Prevents tapping stale keyboard-open coordinates (e.g. 767px above the visible
    footer on API 36 during a stalled IME hide animation) without retrying posting.
    """
    for attempt in range(15):
        dlg = purchase_dialog(root)
        if dlg is not None:
            ime = ime_visible()
            webviews = [n for n in root.iter('node') if n.get('class') == 'android.webkit.WebView']
            db = [int(x) for x in re.findall(r'-?\d+', dlg.get('bounds', ''))]
            wb = [int(x) for x in re.findall(r'-?\d+', webviews[0].get('bounds', ''))] if webviews else []
            gap = (wb[3] - db[3]) if len(db) == 4 and len(wb) == 4 else None
            if not ime and gap is not None and gap <= 150:
                print(f'Dialog settled on poll {attempt}: ime={ime} dlg={db} wv={wb} gap={gap} dlg_focused={dlg.get("focused")}', flush=True)
                return root
            print(f'Dialog settle poll {attempt}: ime={ime} dlg={db} wv={wb} gap={gap} dlg_focused={dlg.get("focused")}', flush=True)
        else:
            print(f'Dialog settle poll {attempt}: dialog=None', flush=True)
        time.sleep(1)
        root = read()
    raise AssertionError('Invoice dialog accessibility bounds remained stale after IME hide')


def tap(label, field=False, scroll=False, max_y=None, activate=True, clickable=False, exact_label=False,
        invoice_only=False):
    print('Tap:', label, flush=True)
    for _ in range(10 if scroll else 3):
        root = read()
        candidates = []
        if invoice_only:
            root = purchase_dialog(root)
            if root is None:
                time.sleep(1)
                continue
        for n in root.iter('node'):
            if invoice_only and (not visible_control(n) or (label == 'QA Supplier 1' and not supplier_name(n))):
                continue
            if (n.get('class') == 'android.widget.EditText') != field:
                continue
            if label not in text(n) or (clickable and n.get('clickable') != 'true'):
                continue
            bounds = [int(x) for x in re.findall(r'\d+', n.get('bounds', ''))]
            if len(bounds) == 4 and 0 <= bounds[0] < bounds[2] <= size[0] and 0 <= bounds[1] < bounds[3] <= (max_y or size[1]):
                exact = label in [n.get(k, '') for k in ('text', 'content-desc', 'hint')]
                if exact_label and not exact:
                    continue
                candidates.append((not exact, (bounds[2]-bounds[0])*(bounds[3]-bounds[1]), bounds))
        if candidates:
            bounds = sorted(candidates)[0][2]
            if activate:
                cx, cy = (bounds[0]+bounds[2])//2, (bounds[1]+bounds[3])//2
                print(f'Tap coords: {label} @ ({cx},{cy}) bounds={bounds}', flush=True)
                adb('shell', 'input', 'tap', str(cx), str(cy))
            return
        if scroll:
            adb('shell', 'input', 'swipe', str(size[0]//2), str(size[1]*3//4), str(size[0]//2), str(size[1]//3), '400')
        else:
            time.sleep(1)
    raise AssertionError('Visible control missing: '+label)

def select_item(name):
    # Accessibility includes nodes occluded by the fixed invoice footer.
    # Bring search into the upper body so results are actually tappable.
    tap('بحث عن صنف أو باركود', field=True, scroll=True, max_y=size[1]//2, invoice_only=migrated)
    adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
    adb('shell', 'input', 'keyevent', *(['KEYCODE_DEL']*24))
    adb('shell', 'input', 'text', name.replace(' ', '%s'))
    tap(name, max_y=size[1]*3//4, invoice_only=migrated)
    root = capture('selected-'+name[-1], name, ready=lambda root: selected_line_ready(root, name))
    search = [n for n in root.iter('node') if n.get('hint') == 'بحث عن صنف أو باركود']
    assert len(search) == 1 and not search[0].get('text'), 'Selection must clear the item search'


def capture_database(stage, uid):
    """Pull only, never seed or replace a file in the migrated workspace."""
    identity = adb('shell', 'stat', '-c', '%d:%i:%u', dbpath).decode().strip()
    assert identity == (out/'upgrade-database-identity.txt').read_text().strip(), 'Upgraded database replaced'
    assert identity.split(':')[-1] == uid, 'Database UID mismatch'
    target = out/f'migrated-{stage}.db'
    for suffix in ('', '-wal', '-shm'):
        assert not Path(str(target)+suffix).exists(), 'Stale migrated purchase evidence'
        if not suffix or subprocess.run(['adb', 'shell', 'test', '-f', dbpath+suffix]).returncode == 0:
            adb('pull', dbpath+suffix, str(target)+suffix)
    return target, identity


def post_on_migrated_database(uid):
    verifier = runpy.run_path(str(Path(__file__).with_name('verify-android-upgrade-data.py')))
    manifest = out/'pre-upgrade-manifest.json'
    company = json.loads(manifest.read_text())['companyName']
    before, first_id = capture_database('before', uid)
    preflight = verifier['verify_migration'](before, manifest)
    post_upgrade = json.loads((out/'upgrade-data-result.json').read_text())
    assert all(post_upgrade[k] == v for k, v in preflight.items()), 'Upgraded workspace mismatch'
    adb('shell', 'am', 'start', '-W', '-n', package+'/.MainActivity')
    home = capture('home', company, ready=home_invoice_action)
    validate_operational_home(ET.tostring(home, encoding='utf-8'), company)
    open_purchase(home)
    tap('آجل', invoice_only=True)
    # The historical workspace defaults to a customer. Explicitly select the
    # supplier for a credit purchase, avoiding any reliance on list order.
    capture('account', 'المورد / الحساب')
    for label in ('QA Customer 1', 'المورد / الحساب', 'حساب الفاتورة'):
        try:
            tap(label, clickable=True, invoice_only=True)
            break
        except AssertionError:
            continue
    else:
        raise AssertionError('Invoice account picker missing')
    tap('QA Supplier 1', invoice_only=True)
    capture('supplier', 'QA Supplier 1')
    select_item('QA Upgrade Item B')
    tap('سعر السطر 1', field=True, scroll=True, max_y=size[1]*3//4, activate=False, invoice_only=True)
    prices = [n.get('text') for n in read().iter('node')
              if n.get('class') == 'android.widget.EditText' and 'سعر السطر' in text(n)]
    if prices != ['1250']:
        tap('سعر السطر 1', field=True, scroll=True, invoice_only=True)
        adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
        adb('shell', 'input', 'keyevent', *(['KEYCODE_DEL']*24))
        adb('shell', 'input', 'text', '1250')
    root = capture('priced', '1,250')
    assert not any('غير معتمدة' in text(n) or 'حدد حساب أصل المخزون' in text(n) for n in root.iter('node'))
    wait_for_settled_dialog(root)
    tap('عمل فاتورة', clickable=True, exact_label=True, invoice_only=True)
    recovered = confirm_saved()
    adb('shell', 'am', 'force-stop', package)
    adb('shell', 'am', 'start', '-W', '-n', package+'/.MainActivity')
    reopened = capture('reopened', company, ready=home_invoice_action)
    validate_operational_home(ET.tostring(reopened, encoding='utf-8'), company)
    adb('shell', 'am', 'force-stop', package)
    after, last_id = capture_database('after', uid)
    result = verifier['verify_migrated_purchase'](before, after, manifest)
    result.update(sdk=36, databaseBefore=first_id, databaseAfter=last_id,
                  headSha=os.environ['GITHUB_SHA'], baselineTag=os.environ['PREVIOUS_RELEASE_TAG'],
                  acknowledgementRecoveryUsed=recovered)
    (out/'migrated-purchase-result.json').write_text(json.dumps(result, indent=2)+'\n')
    print(json.dumps(result), flush=True)


try:
    # Independent UI acceptance, including when another synthetic stage failed.
    adb('shell', 'am', 'force-stop', package)
    adb('shell', 'am', 'start', '-W', '-n', package+'/.MainActivity')
    # Startup may expose neither Home nor Back until the WebView is ready.
    for _ in range(30):
        root = read()
        visible_labels = {n.get(k, '').strip() for n in root.iter('node') for k in ('text', 'content-desc')}
        if 'الشريط السفلي للشاشة الرئيسية' in visible_labels and 'الإدارة' in visible_labels:
            break
        if 'رجوع' in visible_labels:
            tap('رجوع')
        time.sleep(0.5)
    else:
        raise AssertionError('Home did not become visible after startup/Back')
    capture('before-fixture', 'الإدارة', ready=home_invoice_action)
    adb('shell', 'am', 'force-stop', package)
    print(adb('root').decode().strip(), flush=True)
    adb('wait-for-device')
    assert adb('shell', 'id', '-u').decode().strip() == '0'
    info = adb('shell', 'dumpsys', 'package', package).decode()
    uid = re.search(r'\b(?:userId|appId)=(\d+)', info).group(1)
    adb('shell', 'test', '-f', dbpath)
    if migrated:
        post_on_migrated_database(uid)
        sys.exit(0)
    adb('push', str(fixture), '/data/local/tmp/nasqo-pending-qa.db')
    adb('shell', 'cp', '/data/local/tmp/nasqo-pending-qa.db', dbpath)
    adb('shell', 'rm', '-f', dbpath+'-wal', dbpath+'-shm', dbpath+'-journal')
    adb('shell', 'chown', uid+':'+uid, dbpath)
    adb('shell', 'chmod', '600', dbpath)
    adb('shell', 'restorecon', dbpath)
    adb('shell', 'am', 'start', '-W', '-n', package+'/.MainActivity')
    # The WebView can expose its default home tree while Flutter still shows
    # workspace loading. Wait for the restored business title, not that tree.
    home = capture('seeded-home', 'اختبار شراء اصطناعي', ready=home_invoice_action)
    open_purchase(home)
    tap('نقدي')
    capture('purchase-cash', 'QA Supplier')
    for name in ['QA Pending A', 'QA Pending B']:
        select_item(name)
    tap('سعر السطر 2', field=True, scroll=True, max_y=size[1]*3//4, activate=False)
    root = capture('priced', '10,000')
    assert not any('غير معتمدة' in text(n) or 'حدد حساب أصل المخزون' in text(n) for n in root.iter('node'))
    prices = [n for n in root.iter('node') if n.get('class') == 'android.widget.EditText' and 'سعر السطر' in text(n)]
    assert len(prices) == 2 and all(n.get('text') == '5000' for n in prices), 'Both purchase prices must be populated'
    wait_for_settled_dialog(root)
    tap('عمل فاتورة')
    acknowledgement_recovered = confirm_saved()
    adb('shell', 'am', 'force-stop', package)
    adb('shell', 'am', 'start', '-W', '-n', package+'/.MainActivity')
    home = capture('reopened', 'اختبار شراء اصطناعي', ready=home_invoice_action)
    if home_invoice_action(home) == PURCHASE:
        tap('فتح القائمة', clickable=True, exact_label=True)
    tap('حركة المخزون', scroll=True)
    root = capture('inventory-after-restart', 'QA Pending A')
    assert not any('غير معتمدة' in text(n) or 'حدد حساب أصل المخزون' in text(n) for n in root.iter('node'))
    adb('shell', 'am', 'force-stop', package)
    # Read durable SQLite after posting and restart; no test posting bridge.
    with tempfile.TemporaryDirectory(prefix='nasqo-ci-posted-') as folder:
        target = Path(folder)/'posted.db'
        adb('pull', dbpath, str(target))
        for suffix in ['-wal', '-shm']:
            if subprocess.run(['adb', 'shell', 'test', '-f', dbpath+suffix]).returncode == 0:
                adb('pull', dbpath+suffix, str(target)+suffix)
        db = sqlite3.connect(target)
        db.row_factory = sqlite3.Row
        items = records(db, 'inventory_items')
        assert [(r['quantity'], r['avgCost']) for r in items] == [(4, 5000), (6, 5000)]
        assert not records(db, 'legacy_unverified_stock')
        for table in ['legacy_operational_source', 'legacy_operational_chunks', 'legacy_operational_rows', 'legacy_stock_openings']:
            assert records(db, table) == records(source, table), table+' changed'
        approvals = lambda conn: [tuple(r) for r in conn.execute("SELECT stateKey,payloadJson FROM erp_state WHERE stateKey LIKE 'stock_quantity_approval:%' ORDER BY stateKey")]
        assert approvals(db) == approvals(source)
        ledger = records(db, 'ledger_entries')
        old_ledger = {r['id']: r for r in records(source, 'ledger_entries')}
        current_ledger = {r['id']: r for r in ledger}
        assert all(current_ledger.get(key) == value for key, value in old_ledger.items()), 'Historical ledger changed'
        new_ledger = [r for r in ledger if r['id'] not in old_ledger]
        openings = [r for r in new_ledger if r['kind'] == 'opening']
        invoices = [r for r in new_ledger if r['kind'] == 'invoice']
        assert len(openings) == 2 and len(invoices) == 1, 'Opening value once, exactly one new invoice'
        invoice = invoices[0]
        assert invoice['amount'] == 10000 and invoice['payment'] == 'cash' and invoice['direction'] == 'credit'
        assert invoice['warehouseId'] == 'legacy-wh-1' and invoice['postingStatus'] == 'posted'
        assert len(records(db, 'invoice_lines')) == 2 and len(records(db, 'stock_movements')) == 2
        assert len(records(db, 'journal_entries')) == 3
        lines = records(db, 'journal_lines')
        balance = {r['account_id']: r['net'] for r in db.execute('SELECT account_id,SUM(debit_minor-credit_minor) net FROM journal_lines GROUP BY account_id')}
        assert balance['account_QA-Inventory'] == 5000000 and balance['account_QA-Cash'] == -1000000
        assert balance.get('legacy-acc-1', 0) == 0
        assert sum(r['debit_minor']-r['credit_minor'] for r in lines) == 0
        postings = records(db, 'stock_posting_lines')
        assert len(postings) == 2
        assert [(r['before_value'], r['after_value']) for r in postings] == [(1500000, 2000000), (2500000, 3000000)]
        baselines = list(db.execute("SELECT stateKey FROM erp_state WHERE stateKey LIKE 'automatic_stock_baseline:%'"))
        assert len(baselines) == 2
        assert not list(db.execute('PRAGMA foreign_key_check'))
        result = {'result': 'PASS', 'sdk': 36, 'fixtureSha256': hashlib.sha256(fixture.read_bytes()).hexdigest(),
                  'acknowledgementRecoveryUsed': acknowledgement_recovered,
                  'amount': 10000, 'payment': 'cash', 'prices': [5000, 5000], 'quantitiesBefore': [3, 5], 'quantitiesAfter': [4, 6],
                  'approvedNewPurchaseValue': 10000, 'oldCostStillPending': False, 'openingCostPreparedAutomatically': True, 'oldArchiveUnchanged': True,
                  'journalBalanced': True, 'stockMovements': 2, 'newInvoicesAfterRestart': 1,
                  'historicalInvoicesPreserved': len(old_ledger),
                  'inventoryReportReadyAfterRestart': True,
                  'scope': 'Signed Android 16 release, UI entry/posting and inventory report after process restart; durable SQLite checked. Synthetic DB seeded before UI test; not a restore-picker or private-data test.'}
        db.close()
    (out/'purchase-result.json').write_text(json.dumps(result, indent=2)+'\n')
    adb('shell', 'am', 'start', '-W', '-n', package+'/.MainActivity')
    print(json.dumps(result), flush=True)
except Exception:
    try:
        failed_ui = ET.tostring(read(), encoding='utf-8')
        (out/f'{prefix}purchase-failure.xml').write_bytes(failed_ui)
        (out/f'{prefix}purchase-failure.png').write_bytes(adb('exec-out', 'screencap', '-p'))
        # This script requires a synthetic workspace and an isolated CI
        # emulator. Read durable evidence without attempting another posting.
        adb('shell', 'am', 'force-stop', package)
        target = out/f'{prefix}synthetic-purchase-failure.db'
        adb('pull', dbpath, str(target))
        for suffix in ['-wal', '-shm']:
            if subprocess.run(['adb', 'shell', 'test', '-f', dbpath+suffix], capture_output=True).returncode == 0:
                adb('pull', dbpath+suffix, str(target)+suffix)
        with sqlite3.connect(target) as failed:
            failed.row_factory = sqlite3.Row
            summary = {table:records(failed, table) for table in ['inventory_items', 'ledger_entries', 'journal_entries', 'journal_lines', 'stock_posting_documents', 'stock_posting_lines', 'outbox_operations'] if failed.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()}
            (out/f'{prefix}synthetic-purchase-failure.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2)+'\n')
        (out/f'{prefix}purchase-logcat.txt').write_bytes(adb('logcat', '-d', '-v', 'threadtime'))
        # The saved UI draft contains the submitted fields and operation ID.
        # Only this synthetic CI WebView profile is copied for diagnosis.
        subprocess.run(['adb', 'pull', '/data/user/0/'+package+'/app_webview/Default/Local Storage', str(out/f'{prefix}synthetic-purchase-web-storage')], check=False, capture_output=True)
    except Exception as diagnostic_error:
        # Evidence collection is best effort; never replace the original failure.
        print(f'Purchase failure diagnostics incomplete: {diagnostic_error!r}', flush=True)
    raise
