import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { arabicFeedback, isPositiveNotice } from '../src/utils/arabicFeedback.ts';
import { NasqoHybridBridge, HybridBridgeError } from '../src/hybrid/bridge.ts';

test('localized bridge validation keeps Arabic fiscal and item context, code and retryability intact', () => {
  for (const message of ['الفترة مغلقة حتى 2026-12-01.', 'اسم الحساب مكرر بالفعل في SQLite', 'الكمية المتاحة للصنف ABC-001 هي 1.025 حبة.']) {
    const error = new HybridBridgeError('VALIDATION_ERROR', message, true);
    assert.equal(error.message, message);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.retryable, true);
  }
});

test('unknown native diagnostics never become a success or expose private text after transport failure', async () => {
  const bridge = new NasqoHybridBridge();
  bridge.setTransportForTesting({postMessage() { throw new Error('TypeError: PRIVATE_SENTINEL someone@example.invalid'); }});
  await assert.rejects(bridge.invoke('getSnapshot', {workspaceId: 'local-erp-workspace'}), (e: unknown) => {
    assert.ok(e instanceof HybridBridgeError);
    assert.equal(e.code, 'SERVICE_UNAVAILABLE');
    assert.equal(e.retryable, true);
    assert.match(e.message, /[ا-ي]/);
    assert.doesNotMatch(e.message, /PRIVATE_SENTINEL|TypeError|example/);
    return true;
  });
});

test('bridge responses surface actionable Arabic guidance on old native validation errors', async () => {
  const bridge = new NasqoHybridBridge();
  let message = '';
  bridge.setTransportForTesting({postMessage(body) {
    const { requestId, action, protocolVersion } = JSON.parse(body);
    bridge.handleInbound({requestId, action, protocolVersion, kind: 'response', ok: false,
      error: { code: 'VALIDATION_ERROR', retryable: false, message }});
  }});
  for (const [input, expected] of [
    ['Workspace mismatch', /مساحة العمل/], ['Invalid settings', /الإعدادات/],
    ['Missing baseline', /رصيد/], ['تعذّر الحفظ: SQLITE_CONSTRAINT PRIVATE_SENTINEL', /العملية/],
  ] as const) {
    message = input;
    await assert.rejects(bridge.invoke('getSnapshot', {workspaceId: 'local-erp-workspace'}), (e: unknown) => {
      assert.ok(e instanceof HybridBridgeError);
      assert.equal(e.code, 'VALIDATION_ERROR');
      assert.equal(e.retryable, false);
      assert.match(e.message, expected);
      assert.doesNotMatch(e.message, /PRIVATE_SENTINEL|SQLITE_CONSTRAINT/);
      return true;
    });
  }
});

test('the shared shell retains RTL, an accessible toast and its existing flow', () => {
  const source = readFileSync(new URL('../src/Prototype.tsx', import.meta.url), 'utf8');
  assert.match(source, /ref=\{referenceAppRoot\}[^\n]+dir="rtl"/);
  assert.match(source, /<FlowStack initial=\{initial\} onSystemBack=\{handleSystemBack\}/);
  assert.match(source, /className="app-toast" role="status" aria-live="polite"/);
});

test('the toast uses success marks only for affirmative outcomes, never rejected or uncertain writes', () => {
  for (const message of ['تم حفظ الحساب بنجاح', 'تمت استعادة backup.db بالكامل', 'اكتمل الاستيراد']) {
    assert.equal(arabicFeedback(message), message);
    assert.equal(isPositiveNotice(message), true);
  }
  for (const message of ['تم رفض الملف', 'تعذر ترحيل الفاتورة', 'النتيجة غير مؤكدة', 'لم يُحفظ الصنف', 'تم إلغاء حفظ الصورة']) {
    assert.equal(arabicFeedback(message), message);
    assert.equal(isPositiveNotice(message), false);
  }
});

test('credentials and provider errors are never echoed in feedback or debug output', () => {
  const diagnostics: unknown[] = [];
  const original = console.debug;
  try {
    console.debug = (...args) => { diagnostics.push(args); };
    for (const value of ['تعذّر الحفظ: token=PRIVATE_SENTINEL', 'المجلد https://example.invalid/PRIVATE_SENTINEL',
        new Error('رفض الخادم: TypeError: PRIVATE_SENTINEL'), 'PRIVATE_SENTINEL']) {
      const text = arabicFeedback(value);
      assert.match(text, /راجع السجل/);
      assert.doesNotMatch(text, /PRIVATE_SENTINEL/);
      assert.equal(isPositiveNotice(text), false);
    }
  } finally {
    console.debug = original;
  }
  assert.doesNotMatch(JSON.stringify(diagnostics), /PRIVATE_SENTINEL/);
});

test('shared loading labels use standard Arabic without changing accounting words', () => {
  for (const file of ['Prototype.tsx', 'firebase.ts', 'hybrid/serviceAdapter.ts','components/GoogleDriveModal.tsx']) {
    const content = readFileSync(new URL('../src/'+file, import.meta.url), 'utf8');
    assert.doesNotMatch(content, /جاري (?:تحميل|حفظ|تحديث|تصدير|استيراد|رفع|تنزيل|ترحيل)/);
    assert.match(content, /جارٍ /);
  }
  assert.equal(arabicFeedback('الحساب الجاري لمؤسسة تجارية'), 'الحساب الجاري لمؤسسة تجارية');
});
