// Fresh CI AVD only. Use the installed WebView, native document picker and persisted SQLite.
import { _android, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { workbook } from "../tests/smart-accountant-fixture.ts";

const pkg = "com.indexesstore.nasqo_pro_erp";
const adb = (...args:string[]) => execFileSync("adb",args,{timeout:30000}).toString().trim();
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.match(adb("get-serialno"),/^emulator-/);
const file = "smart-items.xlsx";
writeFileSync(file, workbook());
adb("push",file,"/sdcard/Download/"+file);
adb("shell","am","broadcast","-a","android.intent.action.MEDIA_SCANNER_SCAN_FILE","-d","file:///sdcard/Download/"+file);
adb("shell","am","start","-W","-n",pkg+"/.MainActivity");
const [device] = await _android.devices();
try {
  const page = await (await device.webView({pkg},{timeout:60000})).page();
  page.setDefaultTimeout(30000);
  const setup = page.getByTestId("business-setup-modal");
  await expect(setup).toBeVisible({timeout:60000});
  await setup.getByLabel("اسم المنشأة",{exact:true}).fill("Synthetic Import");
  for (const heading of ["إعداد التشغيل","تفضيلاتي","المراجعة"]) {
    await setup.getByRole("button",{name:"التالي",exact:true}).click();
    await expect(setup.locator("header small")).toContainText(heading);
  }
  await setup.getByRole("button",{name:"إكمال التهيئة",exact:true}).click();
  await expect(setup).toBeHidden({timeout:30000});
  await page.getByLabel("فتح القائمة",{exact:true}).click();
  await page.getByLabel("قائمة نسقو",{exact:true}).getByRole("button",{name:"ملف الأصناف",exact:true}).click();
  for (let attempt=0;attempt<2;attempt++) {
    await page.getByRole("button",{name:"خيارات بطاقات الأصناف",exact:true}).click();
    await page.getByTestId("items-import-btn").click();
    const picker = {pkg:/.*documentsui$/};
    try { await device.wait({...picker,text:file},{timeout:6000}); }
    catch {
      await device.tap({...picker,desc:"Show roots"},{timeout:15000});
      await device.tap({...picker,text:"Downloads"},{timeout:15000});
    }
    await device.tap({...picker,text:file},{timeout:15000});
    const dialog = page.getByRole("dialog",{name:"مراجعة الاستيراد"});
    await expect(dialog.locator("tbody tr")).toHaveCount(10,{timeout:30000});
    await expect(dialog.locator("tbody tr").first().locator("td")).toHaveText(
      ["صنف 0","000001","حبة","800.25","1500","درزن","6","9000","كرتون","2","12","18000","حبة","2024-01-01","ريال"]);
    const submit = dialog.getByRole("button",{name:"استيراد البطاقات"});
    await expect(submit).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    await submit.click();
    await expect(dialog).toBeHidden({timeout:30000});
    console.log("Confirmed synthetic workbook",attempt+1);
  }
} finally { await device.close(); }
adb("shell","am","force-stop",pkg);
const db = "/data/user/0/"+pkg+"/databases/nasqo_pro_erp.db";
for (const suffix of ["","-wal","-shm"]) {
  if (adb("shell","if [ -f "+db+suffix+" ]; then echo yes; fi")==="yes")
    adb("pull",db+suffix,"smart.db"+suffix);
}
execFileSync("python3",["-c",`
import sqlite3,json
db=sqlite3.connect("file:smart.db?mode=ro",uri=True)
assert db.execute("pragma integrity_check").fetchone()==("ok",)
assert not list(db.execute("pragma foreign_key_check"))
assert db.execute("select count(*) from inventory_items").fetchone()==(10,)
rows=list(db.execute("select name,sku,unit,quantity,avgCost,warehouseId,settings_json from inventory_items join inventory_unit_settings on item_id=id order by sku"))
assert len(rows)==10
for i,r in enumerate(rows):
    assert r[:6]==(f"صنف {i}",f"{i+1:06}","حبة",0,0,""), r
    s=json.loads(r[6])
    for k,v in dict(catalogReferenceCost=800.25+i,sellingPrice=1500+i,unit2="درزن",count2=6+i,sprice2=9000+i,unit3="كرتون",count3=2,sprice3=18000+i,defaultUnit=i%3+1,expiryDate=f"2024-01-{i+1:02}",currencyCode="ريال",isActive=True).items():
        assert s[k]==v,(i,k,s[k],v)
for table in ["stock_movements","journal_entries","journal_lines","ledger_entries"]:
    assert db.execute("select count(*) from "+table).fetchone()==(0,),table
print("PASS Android: 10 persisted cards, two imports, zero stock and postings")
`],{stdio:"inherit"});
