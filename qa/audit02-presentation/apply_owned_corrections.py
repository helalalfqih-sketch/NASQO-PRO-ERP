"""Exact-blob, allowlisted AUDIT-02 source patch. No services/runtime/financial writes."""
from pathlib import Path
import hashlib, json, subprocess
ROOT=Path.cwd()
EXPECTED={
 'src/Prototype.tsx':'a5d4b5a9a7c0e12c87bd7c1dfc12ebfdf199e482',
 'src/components/SmartHome.tsx':'37b5d0efd762d5fb2f09d4ce84ebf1e0bc5597f3',
 'src/components/ReferenceManagerDialog.tsx':'00184b32a6d9d15e6e30525443d525cf0d24fedd',
 'src/components/erp/ErpFinanceScreen.tsx':'7e9597c8b2ac71a2a32e1584d11cbb09a6302964',
 'src/prototype.css':'1b7cc3f79f5cbc4ee25dad3a489615eb91aeb19c',
 'tests/independent-accessibility-qa.spec.ts':'ea9707ded24a1cc579a93533bfda9a48f9f992ed',
 'tests/catalog-purchase-price-editor.test.mjs':'fa2af1edba03f3cfd8faadfe17cdabcd6602d7ba',
}
def blob(data): return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
original={p:(ROOT/p).read_bytes() for p in EXPECTED}
for p,b in original.items():
 if blob(b)!=EXPECTED[p]: raise SystemExit('Source changed; refuse overwrite: '+p)
texts={p:b.decode() for p,b in original.items()}
def replace(path,old,new,count=1):
 assert texts[path].count(old)==count,(path,'anchor changed',old[:130],texts[path].count(old))
 texts[path]=texts[path].replace(old,new)
p='src/Prototype.tsx'
replace(p,'import { useAppToast } from "./hooks/useAppToast";','import { useAppToast } from "./hooks/useAppToast";\nimport { useModalFocus } from "./hooks/useModalFocus";')
replace(p,'ctx.showToast(initialAccount ? "تم تحديث بيانات الحساب" : import.meta.env.VITE_NASQO_HYBRID === "1" ? "تم إنشاء الحساب وحفظه محليًا" : "تم إنشاء الحساب وحفظه في السحابة");','ctx.showToast(initialAccount ? "تم تحديث بيانات الحساب" : "تم إنشاء الحساب وحفظه");')
replace(p,'      ctx.showToast(errObj.message, 4500);\n','')
# One visible document validation surface; retain original IDs as wrappers.
for old in [
'''            {formError?.field === "account" ? (
              <div className="field-inline-error" role="alert" data-testid="invoice-account-error">
                {formError.message}
              </div>
            ) : null}''',
'''              {formError &&
              (formError.field === "items" || formError.field === "line-qty" || formError.field === "line-price") ? (
                <div className="field-inline-error" role="alert" data-testid="invoice-line-error">
                  {formError.message}
                </div>
              ) : null}''',
'''                {formError?.field === "items" ? <div className="field-inline-error" role="alert">{formError.message}</div> : null}''',
'''              {formError?.field === "amount" ? (
                <div className="field-inline-error" role="alert" data-testid="invoice-amount-error">
                  {formError.message}
                </div>
              ) : null}''',
'''              {formError?.field === "currency" ? <small id="invoice-currency-error" className="field-inline-error" role="alert">{formError.message}</small> : null}''',
]: replace(p,old,'')
replace(p,'''          {formError ? (
            <div ref={invoiceErrorRef} id="invoice-validation-error" className="field-inline-error" role="alert" data-testid="invoice-validation-error">
              {formError.message}
            </div>
          ) : null}''','''          {formError ? (
            <div id={formError.field === "currency" ? "invoice-currency-error" : undefined}
              data-testid={formError.field === "amount" ? "invoice-amount-error" : formError.field === "account" ? "invoice-account-error" : ["items", "line-qty", "line-price"].includes(formError.field) ? "invoice-line-error" : undefined}>
              <div ref={invoiceErrorRef} id="invoice-validation-error" className="field-inline-error" role="alert" data-testid="invoice-validation-error">
                {arabicFeedback(formError.message, "تعذر تأكيد الفاتورة. راجع المدخلات قبل إعادة المحاولة.")}
              </div>
            </div>
          ) : null}''')
replace(p,'  const [leavePrompt, setLeavePrompt] = useState(false);\n  const fields = { content,','  const [leavePrompt, setLeavePrompt] = useState(false);\n  const invoiceDialogRef = useModalFocus<HTMLElement>(open && !leavePrompt);\n  const fields = { content,')
replace(p,'<section className="invoice-modal invoice-modal-pro" role="dialog"','<section ref={invoiceDialogRef} className="invoice-modal invoice-modal-pro" role="dialog"')
start=texts[p].index('function AccountCreateModal(')
a=texts[p][:start];b=texts[p][start:]
b=b.replace('  const ctx = useWorkspace();','  const ctx = useWorkspace();\n  const accountDialogRef = useModalFocus<HTMLElement>(open);',1)
b=b.replace('      <section\n        className={`account-form-modal','      <section ref={accountDialogRef}\n        className={`account-form-modal',1);texts[p]=a+b
# Confirm remote file outcome before optional local tracking and visible success.
start=texts[p].index('  const saveCloudNamedBackup = useCallback(')
end=texts[p].index('\n  const triggerJsonBackup',start)
texts[p]=texts[p][:start]+'''  const saveCloudNamedBackup = useCallback(
    async (backupName: string): Promise<LocalBackupSaveResult | void> => {
      return runWithLoader<LocalBackupSaveResult | void>("جارٍ رفع النسخة الاحتياطية إلى Google Drive...", async () => {
        const exportedAtIso = new Date().toISOString();
        const fileName = buildLocalBackupDownloadName(backupName);
        if (hybrid.isHybrid) {
          const token = getGoogleAccessToken() ?? (await connectGoogleDrive()).accessToken;
          const folder = await findOrCreateDriveFolder(token, "NASQO Pro Backups");
          const saved = await nativeDriveCall<{id?:string;name?:string;cancelled?:boolean}>("backupNative", {name:fileName,parentId:folder.id});
          if (saved.cancelled) return "cancelled";
          if (!saved.id) return; // Unknown outcome: no success, timestamp, or automatic retry.
          setLastBackupIso(recordLastBackupNow(exportedAtIso));
          showToast(`تم حفظ النسخة في Google Drive: ${saved.name ?? fileName}`);
          return "saved";
        }
        let token = getGoogleAccessToken();
        if (!token) token = (await connectGoogleDrive()).accessToken;
        let uploaded: { id?: string } | undefined;
        try {
          const folder = await findOrCreateDriveFolder(token, "NASQO Pro Backups");
          uploaded = await uploadFileToDrive(token, {
            name:fileName, content:await buildBackupJsonString(backupName, exportedAtIso),
            mimeType:"application/json", parentId:folder.id,
            description:"نسخة احتياطية كاملة لنظام نسقو برو ERP",
          });
        } catch (error) {
          // Only established expired-auth recovery; no generic upload retry.
          if (!(error instanceof DriveAuthExpiredError)) throw error;
          const auth = await connectGoogleDrive();
          const folder = await findOrCreateDriveFolder(auth.accessToken, "NASQO Pro Backups");
          uploaded = await uploadFileToDrive(auth.accessToken, {
            name:fileName, content:await buildBackupJsonString(backupName, exportedAtIso),
            mimeType:"application/json", parentId:folder.id,
            description:"نسخة احتياطية كاملة لنظام نسقو برو ERP",
          });
        }
        if (!uploaded?.id) return;
        let trackingFailed = false;
        try {
          await createCloudBackupRecord(user.uid, {
            name:backupName, accountsCount:accounts.length, ledgerCount:ledger.length,
            warehousesCount:warehouses.length, inventoryCount:inventory.length, exportedAtIso,
          });
        } catch { trackingFailed = true; }
        setLastBackupIso(recordLastBackupNow(exportedAtIso));
        showToast(trackingFailed
          ? "حُفظ الملف في Google Drive، لكن تعذر تحديث سجل النسخ المحلي. لا حاجة لإعادة رفعه."
          : `تم حفظ النسخة في Google Drive: ${fileName}`);
        return "saved";
      });
    },
    [accounts.length, buildBackupJsonString, inventory.length, ledger.length,
      runWithLoader, showToast, user.uid, warehouses.length, hybrid.isHybrid],
  );
''' + texts[p][end:]
replace(p,'{error?<p className="reference-error" role="alert">{error}</p>:null}',
        '{error?<p className="reference-error" role="alert">{arabicFeedback(error,"تعذر إكمال إدارة الحساب؛ لم يُؤكّد التغيير.")}</p>:null}')
owner='075e351e76e2f05090645e3bef863011fb57983a'
patch=subprocess.check_output(['git','show',owner+':qa/audit01-domain-closure/AUDIT-02-ITEM-ROUTING-PROPOSAL.patch'])
helper=subprocess.check_output(['git','show',owner+':src/utils/catalogEntryContract.ts'])
assert blob(patch)=='9cc2928eff38dd06de7447e96480f7b8bf01e7eb'
assert blob(helper)=='dc62fd08b1569e2b68aad48f29295eff5f7e8277'
p='src/components/SmartHome.tsx'
replace(p,"import { useMemo, useState } from 'react';","import { useMemo, useState } from 'react';\nimport { useModalFocus } from '../hooks/useModalFocus';\nimport { arabicFeedback } from '../utils/arabicFeedback';")
replace(p,'  const { screenRef } = useScreenPortal();','  const { screenRef } = useScreenPortal();\n  const dialogRef = useModalFocus<HTMLElement>(true, () => screenRef.current?.querySelector<HTMLElement>(\'[aria-label="تفضيلات الرئيسية"]\') ?? null);')
replace(p,'<section className="warehouse-modal" role="dialog"','<section ref={dialogRef} className="warehouse-modal" role="dialog"')
replace(p,"setError(e instanceof Error?e.message:'تعذر حفظ التفضيلات.');","setError(arabicFeedback(e,'تعذر حفظ التفضيلات؛ بقيت اختياراتك لإعادة المحاولة.'));")
replace(p,"{error}{!data?' لم تُعرض أرقام غير متحقق منها.':''}","{arabicFeedback(error,'تعذر تحديث الملخص. تحقّق من الاتصال وأعد المحاولة.')}{!data?' لم تُعرض أرقام غير متحقق منها.':''}")
p='src/components/ReferenceManagerDialog.tsx'
replace(p,"import {createPortal} from 'react-dom';","import {createPortal} from 'react-dom';\nimport {useModalFocus} from '../hooks/useModalFocus';")
replace(p,' const titleId=useId();',' const titleId=useId();\n const focusRef=useModalFocus<HTMLElement>(!hidden);')
replace(p,'<section className="reference-manager-dialog"','<section ref={focusRef} className="reference-manager-dialog"')
p='src/components/erp/ErpFinanceScreen.tsx'
texts[p]='import { arabicFeedback } from "../../utils/arabicFeedback";\n'+texts[p]
replace(p,'{reportError}</section>','{arabicFeedback(reportError,"تعذر قراءة التقرير. أعد المحاولة.")}</section>')
replace(p,"{trialError || 'جارٍ قراءة ميزان المراجعة…'}","{trialError ? arabicFeedback(trialError,'تعذر قراءة ميزان المراجعة. أعد المحاولة.') : 'جارٍ قراءة ميزان المراجعة…'}")
p='src/prototype.css'
replace(p,'--home-muted: var(--nasqo-muted); --home-danger: var(--nasqo-red);','--home-muted: #53647a; --home-danger: var(--nasqo-red);')
texts[p]+='''
/* AUDIT-02: text contrast, narrow filters and visible keyboard focus only. */
.nasqo-app .erp-scope-bar .erp-scope-controls,
.nasqo-app .erp-scope-bar .erp-scope-dates { flex-wrap: wrap; }
.nasqo-app .erp-scope-bar .erp-scope-field { min-width: 0; max-width: 100%; flex: 1 1 140px; }
.nasqo-app .erp-scope-bar .erp-scope-field select,
.nasqo-app .erp-scope-bar .erp-scope-field input { box-sizing: border-box; min-width: 0; width: 100%; max-width: 100%; }
.nasqo-app .erp-card[role="alert"] p { color: inherit; }
html[data-theme="dark"] .nasqo-app .erp-card[role="alert"] { color: #f1f5f9; }
.nasqo-app [role="dialog"] :is(button,input,select,textarea,a):focus-visible,
.nasqo-app [role="alertdialog"] :is(button,input,select,textarea,a):focus-visible {
  outline: 3px solid var(--nasqo-blue, #2563eb); outline-offset: 2px;
}
'''
p='tests/independent-accessibility-qa.spec.ts'
replace(p,'import { mkdirSync, writeFileSync } from "node:fs";','import { mkdirSync, writeFileSync } from "node:fs";\nimport { execFileSync } from "node:child_process";')
replace(p,'test.use({ channel: "chrome", hasTouch: true, deviceScaleFactor: 1 });','test.use({ hasTouch: true, deviceScaleFactor: 1, actionTimeout: 7000 });')
replace(p,'test.setTimeout(8*60_000);','test.setTimeout(150_000);')
assert texts[p].count('.click();')==7
texts[p]=texts[p].replace('.click();','.tap();')
replace(p,'background:getComputedStyle(el).backgroundColor','background:`rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`')
replace(p,'const result={sourceBase:"7bbc553463d089e9a20841448ead077b9b8c2f5a",width,height,','const result={historicalBase:"7bbc553463d089e9a20841448ead077b9b8c2f5a",sourceBase:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),width,height,')
replace(p,'supportedDirections:["ar-RTL","bilingual-merchant-LTR"]','supportedDirections:["ar-RTL"],embeddedBilingualLtr:"SEPARATE_FINANCIAL_BIDI_SUITE"')
p='tests/catalog-purchase-price-editor.test.mjs'
replace(p,"import * as sql from '../server/sqliteDb.ts';","import * as sql from '../server/sqliteDb.ts';\nimport {assertMasterOnlyItemCandidate} from '../src/utils/catalogEntryContract.ts';")
replace(p,'{...defaults,selectedId:id,purchasePriceSupported:supported,','{...defaults,assertMasterOnlyItemCandidate,selectedId:id,purchasePriceSupported:supported,')
# Every lease/anchor validated before staged writes. GitHub refs are NOT changed.
for p,t in texts.items(): (ROOT/p).write_text(t,encoding='utf8')
subprocess.run(['git','apply','--check','-'],input=patch,check=True)
subprocess.run(['git','apply','-'],input=patch,check=True)
(ROOT/'src/utils/catalogEntryContract.ts').write_bytes(helper)
manifest={p:{'before':EXPECTED.get(p),'after':blob((ROOT/p).read_bytes()),'sha256':hashlib.sha256((ROOT/p).read_bytes()).hexdigest()} for p in [*EXPECTED,'src/utils/catalogEntryContract.ts']}
out=ROOT/'qa-evidence/audit02-stage';out.mkdir(parents=True,exist_ok=True)
(out/'changed-blobs.json').write_text(json.dumps(manifest,indent=2))
print(json.dumps(manifest,indent=2))
