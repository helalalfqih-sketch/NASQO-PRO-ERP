import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRODUCT_SHA = '36890916cdbebebe1e8d01f53ca8a55d9cb4e0a2';
export const UNPATCHED_HARNESS_SHA = 'cd6d62d464a34a7739b318f95f7bca8c3a4a4604';
export const APK_SHA256 = '5f55bb0e1746be22b7b61a97bb91dbf5d243d877318805bc5567b4691cb0feaf';
export const ORIGINAL_SHA256 = '20743f0de29e71be761668472b41e53ee1208126da8acf73015aec860f058fb8';
export const ORIGINAL_BLOB = '1b0dc77e1dcd89a74012356d2d289e51a29ef663';
export const WRAPPER_SHA256 = '2635405f2d8c5ed70593446e628b8d2787885c2051aad93f1a809b2ec0575496';
export const WRAPPER_BLOB = '7bb47d831fb20a3c82fec0f803768b2b466ebe3a';
export const EVIDENCE_CLASS = 'CAUSAL_COUNTERFACTUAL_RUNTIME_OVERLAY_ONLY_NOT_PRODUCT_ACCEPTANCE';
export const CSS_RULE = '.reference-account-layer:empty { pointer-events: none; }';
export const STYLE_ID = 'audit05-counterfactual-empty-wrapper-only';
export const ORIGINAL_PATH = 'qa/audit05-v55/account-freeze/verify-account-freeze.ts';
export const GENERATED_PATH = 'qa/audit05-v55/account-freeze/counterfactual.generated.ts';
export const WRAPPER_PATH = 'qa/audit05-v55/account-freeze/run-installed.sh';
export const COUNTERFACTUAL_WRAPPER_PATH = 'qa/audit05-v55/account-freeze/counterfactual-run-installed.sh';

export const ANCHOR = `async function expectFreshHome() {
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات', { timeout: 30_000 });
}
`;

// Only this insertion is added to the immutable diagnostic. No action, assertion,
// deadline, native request, observer, result calculation or error path is replaced.
export const OVERLAY_INSERTION = `  // BEGIN AUDIT05 COUNTERFACTUAL: disposable document CSS only, never a product fix.
  assert.equal(process.env.NASQO_COUNTERFACTUAL_ONLY, 'EMPTY_WRAPPER_POINTER_EVENTS_ONLY');
  assert.equal(source, ${JSON.stringify(PRODUCT_SHA)});
  assert.equal(JSON.parse(fs.readFileSync(out + '/counterfactual-runtime.json', 'utf8')).evidenceClass,
    ${JSON.stringify(EVIDENCE_CLASS)});
  const counterfactualOverlay = await page.evaluate(({ styleId, cssText }) => {
    if (!document.head) throw new Error('Counterfactual requires the current document head');
    let style = document.getElementById(styleId);
    const installedNow = style === null;
    if (style && (!(style instanceof HTMLStyleElement) || style.parentElement !== document.head || style.textContent !== cssText)) {
      throw new Error('Unexpected existing counterfactual style; no replacement is permitted');
    }
    if (!style) {
      style = document.createElement('style');
      style.id = styleId;
      style.textContent = cssText;
      document.head.appendChild(style);
    }
    if (document.querySelectorAll('#' + styleId).length !== 1 || !(style instanceof HTMLStyleElement) || style.disabled) {
      throw new Error('Counterfactual style must be unique and enabled');
    }
    const sheet = style.sheet;
    if (!sheet || sheet.disabled || sheet.cssRules.length !== 1) throw new Error('Counterfactual must contain exactly one CSS rule');
    const rule = sheet.cssRules[0] as CSSStyleRule;
    if (rule.type !== CSSRule.STYLE_RULE || rule.selectorText !== '.reference-account-layer:empty'
        || rule.style.length !== 1 || rule.style.item(0) !== 'pointer-events'
        || rule.style.getPropertyValue('pointer-events') !== 'none' || rule.style.getPropertyPriority('pointer-events') !== '') {
      throw new Error('Counterfactual CSS exceeds the reviewed empty-wrapper rule');
    }
    return { styleId, cssText: style.textContent, cssRule: rule.cssText, installedNow,
      documentTimeOrigin: performance.timeOrigin, url: location.href };
  }, { styleId: ${JSON.stringify(STYLE_ID)}, cssText: ${JSON.stringify(CSS_RULE)} });
  fs.appendFileSync(out + '/counterfactual-overlay.jsonl', JSON.stringify({
    evidenceClass: ${JSON.stringify(EVIDENCE_CLASS)},
    productAcceptance: false, unpatchedProductSHA: source, harnessSource, phase,
    ...counterfactualOverlay,
  }) + '\\n');
  // END AUDIT05 COUNTERFACTUAL.
`;

const directory = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(directory, '../../..');
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const gitBlob = value => createHash('sha1').update(`blob ${Buffer.byteLength(value)}\0`).update(value).digest('hex');
const occurrences = (source, needle) => source.split(needle).length - 1;

export function validateOriginalLayout(source) {
  assert.equal(occurrences(source, ANCHOR), 1, 'Expected one exact Home-freshness insertion site');
  assert.equal(occurrences(source, 'page.reload('), 2, 'Unexpected original reload lifecycle');
  assert.equal(occurrences(source, 'await page.reload(); await expectFreshHome();'), 2,
    'Every original reload must immediately use the unchanged Home-freshness function');
  assert.equal(occurrences(source, 'AUDIT05 COUNTERFACTUAL'), 0, 'Original diagnostic already contains an overlay');
}

export function transformOriginal(source) {
  assert.equal(sha256(source), ORIGINAL_SHA256, 'Unexpected original diagnostic SHA-256; refuse an unreviewed source');
  assert.equal(gitBlob(source), ORIGINAL_BLOB, 'Unexpected original diagnostic Git blob');
  validateOriginalLayout(source);
  const patchedAnchor = ANCHOR.slice(0, -2) + OVERLAY_INSERTION + '}\n';
  const generated = source.replace(ANCHOR, patchedAnchor);
  assert.equal(occurrences(generated, OVERLAY_INSERTION), 1, 'Overlay insertion must be unique');
  assert.equal(generated.replace(OVERLAY_INSERTION, ''), source, 'Removing the overlay must reconstruct every original byte');
  return generated;
}

export function expectedWrapper(source) {
  assert.equal(sha256(source), WRAPPER_SHA256, 'Unexpected original installed wrapper SHA-256');
  assert.equal(gitBlob(source), WRAPPER_BLOB, 'Unexpected original installed wrapper Git blob');
  assert.equal(occurrences(source, 'set -eu\n'), 1);
  assert.equal(occurrences(source, `npx tsx ${ORIGINAL_PATH}`), 1);
  return source.replace('set -eu\n', `set -eu\n# Explicit runtime binding; the original Home prerequisite remains unmodified.\nexport NASQO_COUNTERFACTUAL_ONLY=EMPTY_WRAPPER_POINTER_EVENTS_ONLY\nnode qa/audit05-v55/account-freeze/counterfactual-generate.mjs --verify\n`)
    .replace(`npx tsx ${ORIGINAL_PATH}`, `npx tsx ${GENERATED_PATH}`);
}

function main() {
  const args = process.argv.slice(2);
  assert(args.length === 0 || (args.length === 1 && args[0] === '--verify'), 'Only generation or --verify is supported');
  assert.equal(path.resolve(process.cwd()), ROOT, 'Run from this isolated repository root');
  const original = fs.readFileSync(ORIGINAL_PATH, 'utf8');
  const generated = transformOriginal(original);
  const originalWrapper = fs.readFileSync(WRAPPER_PATH, 'utf8');
  const wrapper = fs.readFileSync(COUNTERFACTUAL_WRAPPER_PATH, 'utf8');
  assert.equal(wrapper, expectedWrapper(originalWrapper), 'Counterfactual wrapper changed beyond verification and run target');
  const manifestPath = 'qa/audit05-v55/account-freeze/counterfactual-manifest.json';
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.evidenceClass, EVIDENCE_CLASS);
  assert.equal(manifest.unpatchedProductSHA, PRODUCT_SHA);
  assert.equal(manifest.unpatchedHarnessSHA, UNPATCHED_HARNESS_SHA);
  assert.equal(manifest.apk.sha256, APK_SHA256);
  assert.equal(manifest.overlay.cssText, CSS_RULE);
  assert.equal(manifest.overlay.styleId, STYLE_ID);
  assert.equal(manifest.originalDiagnostic.sha256, ORIGINAL_SHA256);
  assert.equal(manifest.originalDiagnostic.gitBlob, ORIGINAL_BLOB);
  assert.equal(manifest.generatedDiagnosticSHA256, sha256(generated));
  const out = 'account-freeze-evidence';
  fs.mkdirSync(out, { recursive: true });
  if (args[0] === '--verify') {
    assert.equal(fs.readFileSync(GENERATED_PATH, 'utf8'), generated, 'Generated execution file differs from the reviewed transform');
    assert.equal(fs.readFileSync(out + '/counterfactual-generated.ts', 'utf8'), generated, 'Artifact copy differs from execution file');
    assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Counterfactual execution is restricted to fresh synthetic CI');
    assert.equal(process.env.NASQO_COUNTERFACTUAL_ONLY, 'EMPTY_WRAPPER_POINTER_EVENTS_ONLY');
    assert.equal(process.env.NASQO_PRODUCT_SHA, PRODUCT_SHA);
    assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
    assert.equal(fs.readFileSync('home-android-evidence/product.sha', 'utf8').trim(), PRODUCT_SHA);
    assert.equal(fs.readFileSync('home-android-evidence/apk.sha256', 'utf8').trim().split(/\s+/)[0], APK_SHA256);
    fs.writeFileSync(out + '/counterfactual-runtime.json', JSON.stringify({
      evidenceClass: EVIDENCE_CLASS, productAcceptance: false, recordType: 'PRE_EXECUTION_BINDING_NOT_OUTCOME',
      unpatchedProductSHA: PRODUCT_SHA, unpatchedHarnessSHA: UNPATCHED_HARNESS_SHA,
      counterfactualHarnessSHA: process.env.GITHUB_SHA, apkSHA256: APK_SHA256,
      cssText: CSS_RULE, originalDiagnosticSHA256: ORIGINAL_SHA256,
      generatedDiagnosticSHA256: sha256(generated), wrapperSHA256: sha256(wrapper),
    }, null, 2) + '\n');
  } else {
    fs.writeFileSync(GENERATED_PATH, generated);
    fs.writeFileSync(out + '/counterfactual-generated.ts', generated);
    fs.copyFileSync(manifestPath, out + '/counterfactual-manifest.json');
    fs.writeFileSync(out + '/counterfactual-static-proof.json', JSON.stringify({
      evidenceClass: EVIDENCE_CLASS, productAcceptance: false, installedResult: 'NOT_EXECUTED',
      originalDiagnosticSHA256: sha256(original), originalDiagnosticGitBlob: gitBlob(original),
      generatedDiagnosticSHA256: sha256(generated), overlayInsertionSHA256: sha256(OVERLAY_INSERTION),
      generatorSHA256: sha256(fs.readFileSync(fileURLToPath(import.meta.url))),
      originalWrapperSHA256: sha256(originalWrapper), counterfactualWrapperSHA256: sha256(wrapper),
      exactReconstruction: generated.replace(OVERLAY_INSERTION, '') === original,
      uniqueInsertion: true, originalReloadSites: 2,
      lifecycle: 'Existing initial and post-reload expectFreshHome calls run the overlay after unchanged Home assertions',
    }, null, 2) + '\n');
  }
  process.stdout.write(JSON.stringify({ evidenceClass: EVIDENCE_CLASS, generatedDiagnosticSHA256: sha256(generated),
    exactReconstruction: true, mode: args[0] === '--verify' ? 'runtime-bound' : 'generated', productAcceptance: false }) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
