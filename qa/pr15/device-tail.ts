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
  const closeThrough=adb('shell','date','-u','+%F');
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
} catch (error) {
  diagnostics();
  fs.writeFileSync(out+'/runner-error.txt', String(error));
  throw error;
} finally {
  await browser.close().catch(()=>{});
}
