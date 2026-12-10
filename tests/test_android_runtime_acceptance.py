import ast
import tempfile
import unittest
from pathlib import Path
from scripts.android_runtime_acceptance import PACKAGE, validate_operational_home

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
