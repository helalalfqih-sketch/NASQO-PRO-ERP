import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { parse } from 'acorn';
import {
  ANCHOR, APK_SHA256, COUNTERFACTUAL_WRAPPER_PATH, CSS_RULE, EVIDENCE_CLASS,
  GENERATED_PATH, ORIGINAL_BLOB, ORIGINAL_PATH, ORIGINAL_SHA256, OVERLAY_INSERTION,
  PRODUCT_SHA, ROOT, STYLE_ID, UNPATCHED_HARNESS_SHA, WRAPPER_PATH,
  expectedWrapper, gitBlob, sha256, transformOriginal, validateOriginalLayout,
} from './counterfactual-generate.mjs';

const read = file => fs.readFileSync(`${ROOT}/${file}`, 'utf8');
const original = read(ORIGINAL_PATH);
const generated = transformOriginal(original);
const manifest = JSON.parse(read('qa/audit05-v55/account-freeze/counterfactual-manifest.json'));

test('sealed original diagnostic, wrapper, Home, and discovery helper are unchanged', () => {
  assert.equal(gitBlob(original), ORIGINAL_BLOB);
  assert.equal(sha256(original), ORIGINAL_SHA256);
  assert.equal(gitBlob(read(WRAPPER_PATH)), '7bb47d831fb20a3c82fec0f803768b2b466ebe3a');
  assert.equal(gitBlob(read('scripts/verify-android-home.ts')), 'c5989942c3896dc1b30e6f1f4fc36a44312328f4');
  assert.equal(gitBlob(read('qa/audit05-v55/discover-nasqo-webview.ts')), '6ed2436e2d8114aa0db35db81aada09479f1825b');
});

test('exactly one insertion after both unchanged Home assertions reconstructs every core byte', () => {
  assert.equal(generated.split(OVERLAY_INSERTION).length - 1, 1);
  assert.equal(generated.replace(OVERLAY_INSERTION, ''), original);
  assert.equal(gitBlob(generated.replace(OVERLAY_INSERTION, '')), ORIGINAL_BLOB);
  assert(generated.includes(ANCHOR.slice(0, -2) + OVERLAY_INSERTION + '}\n'));
  assert.equal(sha256(generated), manifest.generatedDiagnosticSHA256);
});

test('unexpected original bytes fail closed before any transform', () => {
  for (const input of ['', original + '\n', original.replace('30_000', '31_000'), original.replace('await expect', '// await expect')]) {
    assert.throws(() => transformOriginal(input), /Unexpected original diagnostic SHA-256/);
  }
});

test('unique anchor and both original post-reload freshness calls are mandatory', () => {
  validateOriginalLayout(original);
  assert.throws(() => validateOriginalLayout(original.replace(ANCHOR, '')), /one exact Home-freshness/);
  assert.throws(() => validateOriginalLayout(original + ANCHOR), /one exact Home-freshness/);
  assert.throws(() => validateOriginalLayout(original.replace('await page.reload(); await expectFreshHome();', 'await page.reload();')), /Every original reload/);
  assert.throws(() => validateOriginalLayout(original + '\nawait page.reload();\n'), /reload lifecycle/);
});

test('installed wrapper differs only by explicit overlay verification and generated run target', () => {
  const wrapper = read(COUNTERFACTUAL_WRAPPER_PATH);
  assert.equal(wrapper, expectedWrapper(read(WRAPPER_PATH)));
  const reconstructed = wrapper.replace(
    '# Explicit runtime binding; the original Home prerequisite remains unmodified.\nexport NASQO_COUNTERFACTUAL_ONLY=EMPTY_WRAPPER_POINTER_EVENTS_ONLY\nnode qa/audit05-v55/account-freeze/counterfactual-generate.mjs --verify\n', '',
  ).replace(`npx tsx ${GENERATED_PATH}`, `npx tsx ${ORIGINAL_PATH}`);
  assert.equal(reconstructed, read(WRAPPER_PATH));
  assert.throws(() => expectedWrapper(read(WRAPPER_PATH) + '\n'), /Unexpected original installed wrapper/);
});

test('fixed empty-only selector has exactly the declared declaration and explicit counterfactual labeling', () => {
  assert.equal(CSS_RULE, '.reference-account-layer:empty { pointer-events: none; }');
  assert.equal(manifest.overlay.cssText, CSS_RULE);
  assert.equal(manifest.overlay.styleId, STYLE_ID);
  assert.equal(manifest.evidenceClass, EVIDENCE_CLASS);
  assert.equal(manifest.productAcceptance, false);
  assert.equal(manifest.unpatchedProductSHA, PRODUCT_SHA);
  assert.equal(manifest.unpatchedHarnessSHA, UNPATCHED_HARNESS_SHA);
  assert.equal(manifest.apk.sha256, APK_SHA256);
  assert(!OVERLAY_INSERTION.includes('force:'));
  assert(!OVERLAY_INSERTION.includes('waitFor'));
  assert(!OVERLAY_INSERTION.includes('setTimeout'));
});

test('all serialized browser callbacks remain free of external keepNames helpers', () => {
  const compiled = transformSync(generated, { loader: 'ts', format: 'esm', target: 'es2022', keepNames: true }).code;
  const ast = parse(compiled, { ecmaVersion: 'latest', sourceType: 'module' });
  const callbacks = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression'
        && node.callee.object.name === 'page' && node.callee.property.name === 'evaluate') {
      const callback = node.arguments[0];
      assert(['ArrowFunctionExpression', 'FunctionExpression'].includes(callback.type));
      callbacks.push(compiled.slice(callback.start, callback.end));
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(ast);
  assert.equal(callbacks.length, 4, 'Three original callbacks plus one synchronous overlay callback');
  for (const callback of callbacks) assert(!/\b__name\b/.test(callback), 'No external serialization helper in a WebView callback');
});

test('emulator settings, matrix, source build, and original deadlines remain identical', () => {
  const prior = read('.github/workflows/audit05-ui-freeze-v55.yml');
  const counterfactual = read('.github/workflows/audit05-ui-freeze-v55-counterfactual.yml');
  const emulator = value => value.match(/        uses: reactivecircus\/android-emulator-runner@v2\n[\s\S]*?          script: [^\n]+/)[0];
  assert.equal(emulator(counterfactual).replace('counterfactual-run-installed.sh', 'run-installed.sh'), emulator(prior));
  const matrix = value => value.match(/    timeout-minutes: [\s\S]*?    steps:/)[0];
  assert.equal(matrix(counterfactual), matrix(prior));
  const env = prior.match(/env:\n([\s\S]*?)jobs:/)[1];
  assert(counterfactual.includes(env));
  assert(!counterfactual.includes('flutter build'));
  assert.equal(generated.replace(OVERLAY_INSERTION, ''), original);
});
