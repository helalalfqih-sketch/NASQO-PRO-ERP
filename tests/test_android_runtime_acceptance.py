import ast
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from scripts.android_runtime_acceptance import PACKAGE, home_invoice_action, migrated_purchase_stage, validate_operational_home

ROOT = Path(__file__).resolve().parent.parent
COMPANY = 'شركة اختبار الترقية الاصطناعي'


def home_xml(*, error='', package=PACKAGE, disabled=False, nonclickable=False):
    enabled = 'false' if disabled else 'true'
    clickable = 'false' if nonclickable else 'true'
    return ('<hierarchy>' + ''.join(
        f'<node package="{package}" enabled="{enabled}" clickable="{clickable}" bounds="[1,1][10,10]" text="{label}" />'
        for label in ('الشريط السفلي للشاشة الرئيسية', 'الإدارة', 'فاتورة جديدة', COMPANY, error) if label
    ) + '</hierarchy>').encode()


class RuntimeAcceptanceTests(unittest.TestCase):
    def test_valid_home(self):
        self.assertTrue(validate_operational_home(home_xml(), COMPANY)['operationalUiReady'])

    def test_dedicated_actions_route_directly_to_purchase_and_keep_legacy_entry(self):
        legacy = ET.fromstring(home_xml())
        self.assertEqual(home_invoice_action(legacy), 'فاتورة جديدة')
        legacy[2].set('text', 'فاتورة بيع')
        ET.SubElement(legacy, 'node', {**legacy[2].attrib, 'text': 'فاتورة شراء'})
        report = validate_operational_home(ET.tostring(legacy), COMPANY)
        self.assertEqual(set(report['requiredLabels']), {
            'الشريط السفلي للشاشة الرئيسية', 'الإدارة', 'فاتورة بيع', 'فاتورة شراء', COMPANY,
        })
        self.assertEqual(home_invoice_action(legacy), 'فاتورة شراء')
        with self.assertRaises(AssertionError):
            validate_operational_home(ET.tostring(legacy), 'Different workspace')

    def test_either_action_missing_or_inaccessible_rejects_split_home(self):
        for action, other in [('فاتورة بيع', 'فاتورة شراء'), ('فاتورة شراء', 'فاتورة بيع')]:
            for defect in ({'clickable': 'false'}, {'enabled': 'false'}, {'package': 'com.other'},
                           {'bounds': '[1,5][2,5]'}, {'visible-to-user': 'false'},
                           {'text': action + ' #1002 QA Supplier 1'}):
                with self.subTest(action=action, defect=defect):
                    root = ET.fromstring(home_xml())
                    root[2].set('text', other)
                    ET.SubElement(root, 'node', {**root[2].attrib, 'text': action, **defect})
                    self.assertIsNone(home_invoice_action(root))
                    with self.assertRaisesRegex(AssertionError, 'missing required controls'):
                        validate_operational_home(ET.tostring(root), COMPANY)

    def test_open_purchase_or_dialog_must_not_be_treated_as_saved_home(self):
        for overlay in ({'text': 'فاتورة شراء جديدة'}, {'class': 'android.app.Dialog'},
                        {'content-desc': 'التحقق من نتيجة الحفظ'}):
            with self.subTest(overlay=overlay):
                root = ET.fromstring(home_xml())
                ET.SubElement(root, 'node', {'package': PACKAGE, **overlay})
                self.assertIsNone(home_invoice_action(root))
                with self.assertRaisesRegex(AssertionError, 'obscures Home'):
                    validate_operational_home(ET.tostring(root), COMPANY)

    def test_empty_hierarchy(self):
        with self.assertRaisesRegex(AssertionError, 'missing required controls'):
            validate_operational_home(b'<hierarchy/>', COMPANY)

    def test_bad_xml(self):
        with self.assertRaisesRegex(AssertionError, 'Invalid Android UI hierarchy'):
            validate_operational_home(b'<hierarchy', COMPANY)

    def test_error_overlay_rejected_even_with_home_markers(self):
        for error in ('تعذر الاتصال بقاعدة البيانات المحلية', 'تعذرت قراءة بيانات SQLite المحلية.'):
            with self.subTest(error=error), self.assertRaisesRegex(AssertionError, 'SQLite error screen'):
                validate_operational_home(home_xml(error=error), COMPANY)

    def test_foreign_package(self):
        with self.assertRaises(AssertionError):
            validate_operational_home(home_xml(package='com.other.app'), COMPANY)

    def test_disabled_controls(self):
        with self.assertRaises(AssertionError):
            validate_operational_home(home_xml(disabled=True), COMPANY)

    def test_noninteractive_controls(self):
        with self.assertRaises(AssertionError):
            validate_operational_home(home_xml(nonclickable=True), COMPANY)

    def test_zero_bounds(self):
        with self.assertRaises(AssertionError):
            validate_operational_home(home_xml().replace(b'[1,1][10,10]', b'[0,0][0,0]'), COMPANY)

    def test_invisible_controls(self):
        with self.assertRaises(AssertionError):
            validate_operational_home(home_xml().replace(b'<node ', b'<node visible-to-user="false" '), COMPANY)

    def test_wrong_workspace(self):
        with self.assertRaisesRegex(AssertionError, 'missing required controls'):
            validate_operational_home(home_xml(), 'Different workspace')

    def test_missing_expected_workspace(self):
        with self.assertRaisesRegex(AssertionError, 'Missing expected workspace'):
            validate_operational_home(home_xml(), '')

    def test_migrated_supplier_requires_selection_in_the_interactive_purchase(self):
        attrs = {'package': PACKAGE, 'enabled': 'true', 'bounds': '[60,200][690,300]'}
        screen = ET.fromstring(home_xml())
        ET.SubElement(screen, 'node', {**attrs, 'text': 'فاتورة شراء #1002 QA Supplier 1 · 5,000 ريال',
                                       'bounds': '[60,2276][1020,2276]'})
        self.assertFalse(migrated_purchase_stage(screen, 'supplier'))
        dialog = ET.SubElement(screen, 'node', {**attrs, 'class': 'android.app.Dialog', 'text': 'فاتورة شراء جديدة'})
        save = ET.SubElement(dialog, 'node', {**attrs, 'clickable': 'true', 'text': 'عمل فاتورة'})
        # Merely opening the list with a matching option must not pass.
        ET.SubElement(dialog, 'node', {**attrs, 'text': 'QA Supplier 1', 'clickable': 'true'})
        selected = ET.SubElement(dialog, 'node', {**attrs, 'class': 'android.widget.Spinner', 'clickable': 'true',
                                                  'hint': 'المورد / الحساب', 'text': 'QA Customer 1'})
        self.assertFalse(migrated_purchase_stage(screen, 'supplier'))
        selected.set('text', 'QA Supplier 1 مشتريات · #201')
        self.assertTrue(migrated_purchase_stage(screen, 'supplier'))
        for node, attr, wrong in (
            (dialog, 'text', 'فاتورة بيع جديدة'), (save, 'clickable', 'false'), (selected, 'enabled', 'false'),
            (selected, 'package', 'other'), (selected, 'text', 'QA Supplier 12'), (selected, 'bounds', '[1,1][2,1]'),
        ):
            with self.subTest(attr=attr, wrong=wrong):
                previous = node.get(attr)
                node.set(attr, wrong)
                self.assertFalse(migrated_purchase_stage(screen, 'supplier'))
                node.set(attr, previous)
        ET.SubElement(dialog, 'node', {**attrs, 'hint': 'البحث عن حساب الفاتورة'})
        self.assertFalse(migrated_purchase_stage(screen, 'supplier'))

    def test_migrated_price_requires_editable_first_line_and_formatted_amount(self):
        attrs = {'package': PACKAGE, 'enabled': 'true', 'bounds': '[60,200][690,300]'}
        screen = ET.Element('hierarchy')
        dialog = ET.SubElement(screen, 'node', {**attrs, 'class': 'android.app.Dialog', 'text': 'فاتورة شراء جديدة'})
        ET.SubElement(dialog, 'node', {**attrs, 'clickable': 'true', 'text': 'عمل فاتورة'})
        amount = ET.SubElement(dialog, 'node', {**attrs, 'text': '1,250 ريال'})
        self.assertFalse(migrated_purchase_stage(screen, 'priced'))
        field = ET.SubElement(dialog, 'node', {**attrs, 'class': 'android.widget.EditText',
                                               'hint': 'سعر السطر 1', 'text': '1250'})
        self.assertTrue(migrated_purchase_stage(screen, 'priced'))
        for node, attr, wrong in (
            (amount, 'text', '11,250 ريال'), (field, 'text', '0'), (field, 'hint', 'سعر السطر 2'),
            (field, 'class', 'android.widget.TextView'), (field, 'bounds', '[1,1][1,2]'),
        ):
            with self.subTest(attr=attr, wrong=wrong):
                previous = node.get(attr)
                node.set(attr, wrong)
                self.assertFalse(migrated_purchase_stage(screen, 'priced'))
                node.set(attr, previous)

    def test_purchase_diagnostic_failure_keeps_original_exception(self):
        # Execute the actual exception-handler AST with injected early startup
        # failure and a failing diagnostic capture; no device or DB is touched.
        source = (ROOT / 'scripts/verify-android-pending-purchase.py').read_text()
        tree = ast.parse(source)
        top_try = next(n for n in tree.body if isinstance(n, ast.Try) and n.handlers)
        path_assignment = next(n for n in tree.body if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'dbpath' for t in n.targets))
        self.assertLess(path_assignment.lineno, top_try.lineno)
        def fail_read():
            raise OSError('diagnostic failure')
        top_try.body = ast.parse("raise AssertionError('original startup failure')").body
        module = ast.fix_missing_locations(ast.Module(body=[top_try], type_ignores=[]))
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(AssertionError, 'original startup failure'):
            exec(compile(module, '<purchase-diagnostic-test>', 'exec'), {'out': Path(tmp), 'read': fail_read, 'ET': __import__('xml.etree.ElementTree', fromlist=['ElementTree'])})


if __name__ == '__main__':
    unittest.main()
