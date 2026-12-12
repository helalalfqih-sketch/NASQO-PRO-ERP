"""Fail-closed operational Home acceptance for isolated Android upgrade tests."""
import argparse
import hashlib
import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = 'com.indexesstore.nasqo_pro_erp'
HOME_MARKERS = frozenset(('الشريط السفلي للشاشة الرئيسية', 'الإدارة'))
LEGACY_INVOICE = 'فاتورة جديدة'
PURCHASE = 'فاتورة شراء'
INVOICE_PAIR = frozenset(('فاتورة بيع', PURCHASE))
ERROR_MARKERS = ('تعذر الاتصال بقاعدة البيانات المحلية', 'تعذرت قراءة بيانات SQLite المحلية')


def _home_controls(root, expected_company=None):
    """Allow a legacy invoice entry or both dedicated actions on interactive Home."""
    if root.tag != 'hierarchy':
        raise AssertionError('Missing Android UI hierarchy')
    visible_labels = set()
    for node in root.iter('node'):
        labels = {' '.join(node.get(k, '').split()) for k in ('text', 'content-desc')}
        if node.get('package') == PACKAGE and (node.get('class') == 'android.app.Dialog'
                or labels & {'فاتورة شراء جديدة', 'فاتورة بيع جديدة', 'التحقق من نتيجة الحفظ'}):
            raise AssertionError('Dialog or invoice still obscures Home')
        # Explicitly reject the error overlay even if a stale Home tree exists.
        if any(error in label for error in ERROR_MARKERS for label in labels):
            raise AssertionError('SQLite error screen in Android UI hierarchy')
        if node.get('package') != PACKAGE or node.get('enabled') != 'true':
            continue
        if node.get('visible-to-user') == 'false' or node.get('displayed') == 'false':
            continue
        bounds = re.fullmatch(r'\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]', node.get('bounds', ''))
        if not bounds:
            continue
        left, top, right, bottom = map(int, bounds.groups())
        if right <= left or bottom <= top or right <= 0 or bottom <= 0:
            continue
        if node.get('clickable') != 'true':
            labels -= INVOICE_PAIR | {'الإدارة', LEGACY_INVOICE}
        visible_labels.update(labels)
    actions = {LEGACY_INVOICE} if LEGACY_INVOICE in visible_labels else INVOICE_PAIR
    required = HOME_MARKERS | actions
    if expected_company is not None:
        required |= {expected_company}
    missing = required - visible_labels
    if missing:
        raise AssertionError('Operational Home missing required controls: ' + ', '.join(sorted(missing)))
    return required


def home_invoice_action(root):
    """Polling helper. Never treat an invoice radio button as Home."""
    try:
        required = _home_controls(root)
    except AssertionError:
        return None
    return PURCHASE if PURCHASE in required else LEGACY_INVOICE


def validate_operational_home(xml: bytes, expected_company: str) -> dict:
    """Require visible enabled Home controls, not just a WebView or XML tree."""
    if not isinstance(expected_company, str) or not expected_company.strip():
        raise AssertionError('Missing expected workspace company name')
    expected_company = ' '.join(expected_company.split())
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as exc:
        raise AssertionError('Invalid Android UI hierarchy') from exc
    required = _home_controls(root, expected_company)
    return {'result': 'PASS', 'operationalUiReady': True,
            'uiSha256': hashlib.sha256(xml).hexdigest(),
            'requiredLabels': sorted(required)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('xml', type=Path)
    parser.add_argument('--manifest', type=Path, required=True)
    args = parser.parse_args()
    try:
        manifest = json.loads(args.manifest.read_text(encoding='utf-8'))
        report = validate_operational_home(args.xml.read_bytes(), manifest.get('companyName'))
    except (OSError, AssertionError, ValueError, AttributeError) as exc:
        print(json.dumps({'result': 'FAIL', 'operationalUiReady': False, 'reason': str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
