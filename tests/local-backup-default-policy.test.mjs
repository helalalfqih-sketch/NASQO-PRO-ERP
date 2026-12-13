import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const adapter = read('src/hybrid/presentationAdapter.tsx');
const services = read('src/hybrid/serviceAdapter.ts');
const screen = read('flutter_app/lib/hybrid/hybrid_react_preview_screen.dart');
const protocol = read('flutter_app/lib/hybrid/hybrid_read_only_protocol.dart');
const restore = read('flutter_app/lib/services/local_backup_restore.dart');
const modal = read('src/components/BackupNameModal.tsx');
const prototype = read('src/Prototype.tsx');

test('ordinary named and unified backups use the plain native target', () => {
  assert.match(adapter, /exportLocalBackup: async \(name, protection = "ordinary"\)/);
  assert.match(adapter, /target:\s*protection === "advanced" \? "local-prompt" : "local"/);
  assert.match(services, /async function downloadUnifiedSqliteFile[\s\S]{0,620}target:\s*"local",/);
  assert.match(protocol, /params\['target'\]=='local-prompt'\?promptExportBackup:exportBackup/);
  assert.match(screen, /exportBackup:\s*_exportBackup,/);
  assert.match(screen, /_exportBackup\(\{bool promptProtection=false\}\)/);
});

test('a separate explicit action preserves the existing protected creation path', () => {
  assert.match(modal, /data-testid="backup-save-protection-btn"/);
  assert.match(modal, /handleLocalSave\(true\)/);
  assert.match(prototype, /exportLocalBackup\(backupName, advancedProtection \? "advanced" : "ordinary"\)/);
  assert.match(screen, /promptExportBackup:\s*\(\)=>_exportBackup\(promptProtection:true\)/);
  assert.match(screen, /final key=encrypted\?await _requestRecoveryKey\(true\):null/);
});

const makeHandler = ({ onSaveLocal, close, haptic, error }) => {
  const match = modal.match(/  const handleLocalSave = async [\s\S]+?(?=\n  const handleGoogleSave)/);
  assert.ok(match, 'target handler must exist');
  const source = stripTypeScriptTypes(match[0]);
  return Function('keyboard', 'setSavingCloud', 'setSaveError', 'onSaveLocal', 'trimmed', 'triggerHaptic', 'onClose', 'arabicFeedback',
    source + ';return handleLocalSave;')({hide(){}}, ()=>{}, error, onSaveLocal, 'synthetic', haptic, close, e => e.message);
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

test('actual protected restore key and occupied replacement confirmation remain required', () => {
  assert.match(restore, /return inspect\(file, name\);[\s\S]{0,200}final key = await requestRecoveryKey\(\);/);
  assert.match(restore, /final plain = await BackupEncryption\.decryptPortable\(await file\.readAsBytes\(\), key\);/);
  assert.match(screen, /if\(!saved\|\|!mounted\)return \(proceed:false,sha:null\);/);
  assert.match(screen, /تأكيد استبدال قاعدة العمل/);
  assert.match(screen, /sha:sha256\.convert\(bytes\)\.toString\(\)/);
});
