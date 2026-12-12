  const state=()=>JSON.parse(execFileSync('python3',['qa/pr15/admin-records.py'],{encoding:'utf8',timeout:60000}));
  const before=state();assert.equal(Object.keys(before.employees).length,0);
  const sample=JSON.parse(fs.readFileSync('tests/fixtures/erp-crud.json','utf8')).employees;
  const rows=Array.from({length:27},(_,i)=>({...sample, id:'qa-employee-'+String(i).padStart(2,'0'),name:'QA Employee '+String(i).padStart(2,'0')}));
  for (const row of rows) { delete row.accountId; }
  for(let i=0;i<rows.length;i+=9){
    await command(page,'saveErpRecords',{workspaceId,changes:rows.slice(i,i+9).map(record=>({collection:'employees',operation:'create',record,expectedRevision:0}))});
  }
  const full=state();assert.equal(Object.keys(full.employees).length,27);
  for(const length of [0,1,25]){
    await assert.rejects(()=>command(page,'saveErpRecords',{workspaceId,employees:rows.slice(0,length)}));
    assert.deepEqual(state(),full);
  }
  await page.reload();await expectFreshHome(page);
  await page.getByRole('button',{name:'فتح القائمة',exact:true}).click();
  await page.locator('.drawer-sections').getByRole('button',{name:'الموارد البشرية والرواتب',exact:true}).click();
  const list=page.getByTestId('crud-employees');
  await expect(list).toBeVisible({timeout:30000});await expect(list.locator('article')).toHaveCount(25);
  const target=rows[26], key='erp-record:employees:'+target.id;
  await list.getByLabel('بحث الموظفون').fill(target.name);
  const row=list.getByTestId('record-'+target.id);
  await expect(list.locator('article')).toHaveCount(1);
  await row.getByRole('button',{name:'حذف',exact:true}).click();
  let confirm=page.getByRole('alertdialog');
  await confirm.getByRole('button',{name:'إلغاء',exact:true}).click();
  assert.deepEqual(state(),full);
  await assert.rejects(()=>command(page,'saveErpRecords',{workspaceId,changes:[{collection:'employees',operation:'delete',record:{id:target.id},expectedRevision:0}]}));
  assert.deepEqual(state(),full);
  await row.getByRole('button',{name:'حذف',exact:true}).click();
  confirm=page.getByRole('alertdialog');
  await confirm.getByRole('button',{name:'تأكيد الحذف',exact:true}).click();
  await expect(confirm).toBeHidden();await expect(list.locator('article')).toHaveCount(0);
  await browser.close();adb('shell','am','force-stop',pkg);adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
  ({browser,page}=await connect());
  const after=state();assert.deepEqual(after.protected,full.protected);
  assert.ok(after.employees[key]._deleted);
  for(const r of rows.slice(0,-1)){
    const k='erp-record:employees:'+r.id;assert.deepEqual(after.employees[k],full.employees[k]);
  }
  assert.equal(Object.values(after.employees).filter((e:any)=>!e._deleted).length,26);
  fs.writeFileSync(out+'/admin-acceptance.json',JSON.stringify({sdk,source:process.env.APP_SHA,apk:process.env.APK_SHA,
    created:27,visibleFirstPage:25,visibleFiltered:1,rejectedOmissions:[0,1,25],staleRejected:true,cancelled:true,
    explicitlyDeleted:target.id,survivorsAfterRestart:26,protected:after.protected,integrity:'ok',foreignKeyErrors:0},null,2));
} catch(error){
  diagnostics();fs.writeFileSync(out+'/admin-error.txt',String(error));await page.screenshot({path:out+'/admin-error.png'}).catch(()=>{});throw error;
} finally {await browser.close();}
