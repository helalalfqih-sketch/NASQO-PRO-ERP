import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { backupSaveFeedback } from '../src/utils/backupDialogFeedback.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const adapter = read('src/hybrid/presentationAdapter.tsx');
const services = read('src/hybrid/serviceAdapter.ts');
const screen = read('flutter_app/lib/hybrid/hybrid_react_preview_screen.dart');
const protocol = read('flutter_app/lib/hybrid/hybrid_read_only_protocol.dart');
const restore = read('flutter_app/lib/services/local_backup_restore.dart');
const modal = read('src/components/BackupNameModal.tsx');
const prototype = read('src/Prototype.tsx');

test('CR-BKP-001: ordinary named and unified backups use only the plain local native target', () => {
  assert.match(adapter, /exportLocalBackup: async \(name\) =>/);
  assert.match(adapter, /target:"local"/);
  assert.doesNotMatch(adapter, /local-prompt/);
  assert.match(services, /async function downloadUnifiedSqliteFile[\s\S]{0,620}target:\s*"local",/);
  assert.match(protocol, /params\['target'\]!='local'/);
  assert.doesNotMatch(protocol, /local-prompt|promptExportBackup/);
  assert.match(screen, /exportBackup:\s*_exportBackup,/);
  assert.match(screen, /Future<bool> _exportBackup\(\)async\{/);
  assert.match(screen, /_savePortable\(bytes,stem,encrypted:false\)/);
  assert.match(screen, /النسخة غير مشفرة ويمكن لأي شخص يمتلك الملف قراءتها/);
});

test('CR-BKP-001: user-facing manual encrypted-export option is absent while safety copy remains', () => {
  assert.doesNotMatch(modal, /backup-save-protection-btn|allowAdvancedProtection|خيارات التشفير/);
  assert.match(modal, /showUnencryptedNotice = false/);
  assert.match(modal, /\{showUnencryptedNotice \? <p[^>]*data-testid="backup-unencrypted-notice"[^>]*>.*غير مشفّر ويمكن لأي شخص يمتلك الملف قراءته/);
  assert.doesNotMatch(prototype, /allowAdvancedProtection|advancedProtection/);
  assert.match(prototype, /showUnencryptedNotice=\{hybrid\.isHybrid\}/);
  assert.match(prototype, /exportLocalBackup\(backupName\)/);
  assert.doesNotMatch(screen, /promptExportBackup|promptProtection/);
  assert.match(screen, /_chooseEncryption\(safety:true\)/);
});

const makeHandler = ({ onSaveLocal, close, haptic, error, notice = () => {} }) => {
  // Exercise the real begin/isCurrent/finish/release closure, not a copied
  // implementation or an orphan handler with missing lexical dependencies.
  const match = modal.match(/  const begin = [\s\S]+?(?=\n  const handleGoogleSave)/);
  assert.ok(match, 'complete operation closure must exist');
  const source = stripTypeScriptTypes(match[0]);
  return Function('keyboard', 'setSavingTarget', 'setSaveError', 'setSaveNotice', 'onSaveLocal',
    'trimmed', 'triggerHaptic', 'onClose', 'arabicFeedback', 'backupSaveFeedback', 'pending', 'session',
    source + ';return handleLocalSave;')(
      { hide() {} }, () => {}, error, notice, onSaveLocal, 'synthetic', haptic, close,
      e => e.message, backupSaveFeedback, { current: null }, { current: 1 },
    );
};

test('local save cancellation does not close the dialog or signal success', async () => {
  const seen=[];
  const handler=makeHandler({onSaveLocal:async()=>'cancelled',close:()=>seen.push('close'),haptic:value=>seen.push(value),error:()=>{}});
  await handler();
  assert.deepEqual(seen, []);
});

test('local save failure reports inline and preserves dialog; confirmed saves close', async () => {
  const seen=[];
  const settings={close:()=>seen.push('close'),haptic:v=>seen.push(v),error:v=>{if(v)seen.push(v);}};
  await makeHandler({...settings,onSaveLocal:async()=>{throw new Error('synthetic write error');}})();
  assert.deepEqual(seen, ['warning','synthetic write error']);
  seen.length=0;
  await makeHandler({...settings,onSaveLocal:async()=>'saved'})();
  assert.deepEqual(seen, ['success','close']);
});

test('requested browser download is not a verified save or success haptic', async () => {
  const seen=[];
  const handler=makeHandler({onSaveLocal:async()=>'requested',close:()=>seen.push('close'),haptic:v=>seen.push(v),error:()=>{}});
  await handler();
  assert.deepEqual(seen, ['close']);
  const webBranch=prototype.match(/const fileName = buildLocalBackupDownloadName\(backupName\);([\s\S]*?)\n      \}\);/);
  assert.ok(webBranch);
  assert.match(webBranch[1], /return "requested";/);
  assert.doesNotMatch(webBranch[1], /recordLastBackupNow|setLastBackupIso|triggerHaptic\("success"\)/);
});

test('missing save acknowledgment stays uncertain without success, closing or automatic retry', async () => {
  let requests = 0;
  const seen = [];
  const handler = makeHandler({onSaveLocal:async()=>{requests++;},close:()=>seen.push('close'),haptic:v=>seen.push(v),error:v=>{if(v)seen.push(v);}});
  await handler();
  assert.equal(requests, 1);
  assert.deepEqual(seen, [backupSaveFeedback(undefined, 'local').message]);
});

test('two simultaneous local activation events share the real synchronous operation lock', async () => {
  let resolve, requests = 0;
  const pending = new Promise(done => { resolve = done; });
  const seen = [];
  const handler = makeHandler({onSaveLocal:()=>{requests++;return pending;},close:()=>seen.push('close'),haptic:v=>seen.push(v),error:()=>{}});
  const first = handler();
  await handler();
  assert.equal(requests, 1);
  assert.deepEqual(seen, []);
  resolve('saved');
  await first;
  assert.deepEqual(seen, ['success', 'close']);
});

test('actual protected restore key and occupied replacement confirmation remain required', () => {
  assert.match(restore, /return inspect\(file, name\);[\s\S]{0,200}final key = await requestRecoveryKey\(\);/);
  assert.match(restore, /final plain = await BackupEncryption\.decryptPortable\(await file\.readAsBytes\(\), key\);/);
  assert.match(screen, /if\(!saved\|\|!mounted\)return \(proceed:false,sha:null\);/);
  assert.match(screen, /تأكيد استبدال قاعدة العمل/);
  assert.match(screen, /sha:sha256\.convert\(bytes\)\.toString\(\)/);
  assert.match(prototype, /createNativeLocalRestoreRunner\([\s\S]{0,400}hybridBridge\.invoke<"restoreLocalBackup",\s*\{\s*nativeRestored\?:\s*boolean;\s*cancelled\?:\s*boolean\s*\}>\(\s*"restoreLocalBackup",\s*\{\s*workspaceId:\s*user\.uid\s*\},\s*\)/);
  const restoreRunnerCalls = [...prototype.matchAll(/void runNativeLocalRestore\(\);/g)];
  assert.equal(restoreRunnerCalls.length, 2, 'Both interactive restoreLocalBackup entrypoints must use the shared single-reload lifecycle runner');
  assert.doesNotMatch(prototype, /"restoreLocalBackup",\{workspaceId:user\.uid\},\{timeoutMs:300_000\}/);
});
