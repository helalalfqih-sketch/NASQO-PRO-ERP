  const record = (name: string, data: unknown) =>
    fs.writeFileSync(out + '/' + name + '.json', JSON.stringify(data, null, 2));
  function database(stage: string) {
    execFileSync('python3', ['qa/pr15/db_snapshot.py',stage], {stdio:'inherit'});
    return JSON.parse(fs.readFileSync(out + '/' + stage + '.json','utf8'));
  }
  async function restart() {
    await browser.close();
    adb('shell','am','force-stop',pkg);
    adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
    ({page,browser} = await connect());
    await page.waitForFunction(()=>!!(window as any).__nasqoHybridReady, {timeout:30000});
  }
  function freeSale(id:string, number:number, date:string) {
    return {id, accountId:customer.id, accountName:customer.name, kind:'invoice', invoiceContent:'free',
      payment:'credit', direction:'debit', currency:'ريال', amount:12,entryDate:date,entryNumber:number,
      lines:[{itemName:'QA service',unit:'خدمة',quantity:1,price:12,total:12}]};
  }
  const post = (payload: unknown) => command(page,'createLedgerEntry',{workspaceId,payload});
  const settings = (updates: unknown) => command(page,'saveWorkspaceSettings',{workspaceId,updates});
  assert.equal((await post(freeSale('pre-close',501,'2024-02-28'))).entry.id,'pre-close');
  await settings({closedUntilDate:'2024-02-29'});
  await restart();
  assert.equal((await command(page,'getSnapshot',{workspaceId})).workspace.closedUntilDate,'2024-02-29');
  const before = database('before-rejections');
  const rejects: Record<string,string> = {};
  const responseCodes: Record<string,string> = {};
  for(const [label,fn] of [
    ['invalid-calendar',()=>settings({closedUntilDate:'2023-02-29'})],
    ['prior-day',()=>post(freeSale('qa-closed-28',502,'2024-02-28'))],
    ['inclusive-leap-day',()=>post(freeSale('qa-closed-29',502,'2024-02-29'))],
    ['closed-metadata',()=>command(page,'updateLedgerEntry',{workspaceId,entryId:'pre-close',payload:{accountId:customer.id,details:'QA edit'}})],
  ] as const) {
    await assert.rejects(fn, (error: Error) => {
      rejects[label]=error.message;
      responseCodes[label]=error.message.match(/"code":"([^"]+)"/)?.[1]??'NO_RESPONSE';
      return ['VALIDATION_ERROR','SERVICE_UNAVAILABLE'].includes(responseCodes[label]);
    });
    const after=database('after-' + label);
    assert.deepEqual(after.tables,before.tables,'Rejected operation mutated persisted rows: '+label);
  }
  const open = await post(freeSale('qa-open-01',502,'2024-03-01'));
  assert.equal(open.entry.id,'qa-open-01');
  record('bridge-boundaries',{sdk,closed:'2024-02-29',rejects,responseCodes,open:{id:open.entry.id,date:open.entry.entryDate},
    unchangedTables:Object.keys(before.tables).length});
  const closeThrough=new Date((Number(adb('shell','date','+%s'))+3*3600)*1000).toISOString().slice(0,10);
  assert.match(closeThrough,/^\d{4}-\d{2}-\d{2}$/);
  const name='fiscal-period.json';
  const fixture={
    format:'nasqo-unified-sqlite-export-v2',version:2,
    workspace:{companyName:'Independent fiscal QA',defaultCurrency:'ريال',closedUntilDate:closeThrough},
    currencies:[{id:1,code:'SAR',name:'ريال'}],accountGroups:[],cashboxes:[],
    accounts:[{id:'supplier',name:'QA Supplier',category:'purchases',currency:'ريال',codeNumber:1,openingBalance:0}],
    warehouses:[{id:'wh-a',name:'QA Warehouse',isDefault:true}],
    inventory:[{id:'pending',name:'QA Item',unit:'piece',warehouseId:'wh-a',currencyCode:'ريال',
      quantity:2,avgCost:5,quantityUnverified:true}],
    ledger:[{id:'historical-purchase',accountId:'supplier',accountName:'QA Supplier',currency:'ريال',
      kind:'invoice',docType:3,postingStatus:'posted',sourceOrigin:'legacy_sqlite',exchangeRate:1,
      entryDate:'2020-01-01',entryNumber:1,direction:'credit',payment:'credit',warehouseId:'wh-a',
      amount:10,rawMadin:10,rawDain:0,invoiceContent:'items',lines:[{lineKind:'item',inventoryItemId:'pending',
        warehouseId:'wh-a',itemName:'QA Item',quantity:2,unitNum:1,price:5,total:10}]}]
  };
  fs.writeFileSync(out+'/'+name,JSON.stringify(fixture));
  const target=(sdk==='30'?'/sdcard/':'/sdcard/Download/')+name;
  adb('push',out+'/'+name,target);
  adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+target);
  await page.evaluate((workspaceId)=>{
    const w=window as any,prior=w.__nasqoHybridReceive,requestId='pr15-import';
    w.__qaRestoreReply=null;
    w.__nasqoHybridReceive=(raw:any)=>{
      const result=typeof raw==='string'?JSON.parse(raw):raw;
      if(result.requestId!==requestId) return prior(raw);
      w.__qaRestoreReply=result;w.__nasqoHybridReceive=prior;return true;
    };
    (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',kind:'request',
      requestId,action:'restoreLocalBackup',idempotencyKey:requestId,payload:{workspaceId}}));
  }, workspaceId);
  execFileSync('python3',['qa/pr15/picker_unified.py',name,'apply'],{stdio:'inherit',timeout:420000});
  await page.waitForFunction(()=>(window as any).__qaRestoreReply?.requestId==='pr15-import', {timeout:30000});
  const reply=await page.evaluate(()=>(window as any).__qaRestoreReply);
  record('restore-receipt',reply);
  assert.equal(reply.ok,true);assert.equal(reply.data.nativeRestored,true);assert.equal(reply.data.restoreMode,'operational');
  await restart();
  const restored=await command(page,'getSnapshot',{workspaceId});
  assert.equal(restored.ledger.find((e:any)=>e.id==='historical-purchase')?.amount,10);
  const final=database('after-restore-restart');
  const violations=final.openings.filter((r:any)=>r.entryDate<=closeThrough);
  let acceptedAfterRestore=false, postError='';
  try {
    const probe=await post({...freeSale('post-restore-closed',919,closeThrough),accountId:'supplier',
      accountName:'QA Supplier',direction:'credit'});
    acceptedAfterRestore=probe.entry?.id==='post-restore-closed';
  } catch(error) { postError=String(error); }
  const verdict={app:process.env.APP_SHA,apk:process.env.APK_SHA,sdk,closeThrough,
    restoredClose:restored.workspace.closedUntilDate??null,sourceRecords:fixture.ledger.length,
    cutovers:final.cutovers,restoredHistoryAmount:10,newOpenings:final.openings,violations,acceptedAfterRestore,postError,responseCodes};
  record('restore-verdict',verdict);
  console.log('FISC-001 after device restart:', JSON.stringify(verdict));
  assert.equal(restored.workspace.closedUntilDate,closeThrough,'Imported period lock must survive device restart');
  assert.deepEqual(violations,[],'Restore posted a NEW stock opening within a closed period');
  assert.equal(acceptedAfterRestore,false,'A restored lock must protect subsequent financial writes');
  for(const [label,code] of Object.entries(responseCodes))
    assert.equal(code,'VALIDATION_ERROR','Financial rejection must be reported as validation: '+label);
  const afterRejected=database('after-restore-rejected-post');
  assert.deepEqual(afterRejected.tables,final.tables,'Closed posting after restart must be atomic');
  console.log('Original FISC regression passed on API '+sdk);
  const orphaned = final.cutovers.filter((item:any) =>
    item.value_minor !== 0 && !item.ledger_id && item.valuation_date <= closeThrough);
  record('closed-financial-cutover',{sdk,orphaned});
  console.log('Closed-period operational valuations:',JSON.stringify({sdk,orphaned}));
  assert.deepEqual(orphaned,[],'A finalized nonzero stock baseline on the closed date must reconcile with its journal');
  assert.deepEqual(final.cutovers,[],'A closed period must defer the entire valued baseline');
  assert.deepEqual(final.readinessMarker,[],'Active cutover cannot be marked complete during a closed period');
  const archived=(data:any,group:string,id:string)=>JSON.parse(data.historicalInput.find((r:any)=>r.collection===group && r.record_id===id).row_json);
  const originalItem=archived(final,'inventory','pending');
  const originalPurchase=archived(final,'ledger','historical-purchase');
  assert.equal(originalItem.quantity,2);
  assert.equal(originalItem.avgCost,5);
  assert.equal(originalPurchase.amount,10);
  assert.equal(originalPurchase.lines[0].quantity,2);
  await restart();
  await command(page,'getSnapshot',{workspaceId});
  const repeatedClosed=database('second-closed-initialization');
  for(const part of ['historicalInput','cutovers','stock','openingLegs','sourceLedger','readinessMarker']){
    assert.deepEqual(repeatedClosed[part],final[part],'Closed restart changed '+part);
  }

  async function picked(action:string,payload:any,requestId:string,name:string,mode:string){
    await page.evaluate(({action,payload,requestId})=>{
      const w=window as any;
      const prior=w.__nasqoHybridReceive;
      w.__round3Reply=null;
      w.__nasqoHybridReceive=(raw:any)=>{
        const value=typeof raw==='string'?JSON.parse(raw):raw;
        if(value.requestId!==requestId)return prior(raw);
        w.__round3Reply=value;w.__nasqoHybridReceive=prior;return true;
      };
      (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',kind:'request',requestId,action,idempotencyKey:requestId,payload}));
    },{action,payload,requestId});
    execFileSync('python3',['qa/pr15/picker_unified.py',name,mode],{stdio:'inherit',timeout:430000});
    await page.waitForFunction((rid:string)=>(window as any).__round3Reply?.requestId===rid,requestId,{timeout:45000});
    const result=await page.evaluate(()=>(window as any).__round3Reply);
    record(requestId+'-receipt',result);
    return result;
  }
  const exported=await picked('backupWorkspace',{workspaceId,target:'local'},'round3-export','native-export','export');
  assert.equal(exported.data.saved,true);
  const exportName=JSON.parse(fs.readFileSync(out+'/native-export-name.json','utf8'));
  assert.match(exportName,/^nasqo-android-\d{4}-\d{2}-\d{2}\.back$/);
  const savedPath=adb('shell',"find /storage/emulated/0 -path /storage/emulated/0/Android -prune -o -type f -name '"+exportName+"' -print").split('\n').filter(p=>p.trim().endsWith('/'+exportName));
  assert.equal(savedPath.length,1,'Exactly one authentic app export required');
  adb('pull',savedPath[0],out+'/qa-round3.back');
  const bytes=fs.readFileSync(out+'/qa-round3.back');
  const envelope=JSON.parse(bytes.toString());
  const {createHash}=await import('node:crypto');
  const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
  assert.equal(envelope.format,'nasqo-android-backup-v1');
  assert.equal(hash(envelope.payload),envelope.sha256);
  const nativeTables=JSON.parse(envelope.payload).tables;
  assert.equal(nativeTables.ledger_entries.find((r:any)=>r.id==='historical-purchase').amount,10);
  function stage(name:string){
    const location=(sdk==='30'?'/sdcard/':'/sdcard/Download/')+name;
    adb('push',out+'/'+name,location);
    adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+location);
  }
  fs.writeFileSync(out+'/qa-invalid.back',JSON.stringify({...envelope,sha256:'0'.repeat(64)}));
  stage('qa-invalid.back');stage('qa-round3.back');
  const beforeInvalid=database('before-invalid-native');
  const invalid=await picked('restoreLocalBackup',{workspaceId},'round3-invalid','qa-invalid.back','reject');
  assert.equal(invalid.data.cancelled,true);
  const afterInvalid=database('after-invalid-native');
  assert.deepEqual(afterInvalid.tables,beforeInvalid.tables,'Rejected native restore changed the destination');
  const valid=await picked('restoreLocalBackup',{workspaceId},'round3-native','qa-round3.back','native');
  assert.equal(valid.data.nativeRestored,true);
  await restart();
  const loaded=await command(page,'getSnapshot',{workspaceId});
  assert.equal(loaded.workspace.closedUntilDate,closeThrough);
  const reopened=database('reopened-native-still-closed');
  for(const part of ['historicalInput','cutovers','stock','openingLegs','sourceLedger','readinessMarker']){
    assert.deepEqual(reopened[part],final[part],'Native round trip changed '+part);
  }
  const openUntil=new Date(Date.parse(closeThrough+'T00:00:00Z')-86400000).toISOString().slice(0,10);
  await settings({closedUntilDate:openUntil});
  await restart();
  const opened=await command(page,'getSnapshot',{workspaceId});
  assert.equal(opened.workspace.closedUntilDate,openUntil);
  const applied=database('open-period-applied');
  assert.deepEqual(applied.historicalInput,final.historicalInput);
  assert.equal(applied.sourceLedger.filter((e:any)=>e.id==='historical-purchase').length,1);
  assert.equal(applied.cutovers.length,1);assert.equal(applied.openings.length,1);assert.equal(applied.readinessMarker.length,1);
  const b=applied.cutovers[0],j=applied.openings[0],stock=applied.stock.find((e:any)=>e.id==='pending');
  assert.equal(b.quantity,2);assert.equal(b.value_minor,1000);assert.equal(b.ledger_id,j.id);
  assert.equal(stock.quantity,2);assert.equal(stock.avgCost,5);
  assert.ok(j.entryDate>openUntil);assert.equal(j.debitMinor,1000);assert.equal(j.creditMinor,1000);
  assert.equal(applied.openingLegs.find((l:any)=>l.account_id===b.inventory_account_id)?.debit_minor,1000);
  assert.equal(applied.openingLegs.find((l:any)=>l.account_id===b.offset_account_id)?.credit_minor,1000);
  await restart();await command(page,'getSnapshot',{workspaceId});
  const twice=database('open-period-second-initialization');
  for(const part of ['historicalInput','cutovers','stock','openingLegs','sourceLedger','readinessMarker']){
    assert.deepEqual(twice[part],applied[part],'Repeated opening changed '+part);
  }
  const result={sdk,source:process.env.APP_SHA,apk:process.env.APK_SHA,nativeBackupSha:hash(bytes),closed:closeThrough,openUntil,
    historicalQuantity:originalItem.quantity,historicalCost:originalItem.avgCost,historicalAmount:originalPurchase.amount,closedBaselines:final.cutovers.length,
    unchangedRejectedTables:Object.keys(afterInvalid.tables).length,readyOnOpen:applied.readinessMarker.length,
    openInventoryQuantity:stock.quantity,openInventoryValueMinor:b.value_minor,openingJournalId:j.id,openingDebits:j.debitMinor,openingCredits:j.creditMinor,
    openingCountAfterSecondRestart:twice.openings.length,sqliteIntegrity:twice.integrity,foreignKeys:twice.foreignKeys};
  record('third-fiscal-acceptance',result);
  console.log('Independent fiscal round-trip and reopening:',JSON.stringify(result));
} catch (error) {
  diagnostics();
  fs.writeFileSync(out+'/runner-error.txt', String(error));
  throw error;
} finally {
  await browser.close().catch(()=>{});
}
