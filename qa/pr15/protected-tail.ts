  // No diagnostics after key creation. No key enters the WebView or any file.
  const {randomBytes,createHash,createDecipheriv}=await import('node:crypto');
  const {spawnSync}=await import('node:child_process');
  assert.match(process.env.APP_SHA??'',/^[0-9a-f]{40}$/);
  const installed=adb('shell','pm','path',pkg);
  assert.match(installed,/^package:\/data\/app\/[^\n]+\/base\.apk$/);
  assert.equal(adb('shell','sha256sum',installed.substring(8)).split(/\s+/)[0],process.env.APK_SHA);
  assert.equal(adb('shell','settings','get','global','wifi_on'),'0');
  assert.equal(adb('shell','run-as',pkg,'id').startsWith('uid='),true);
  function fresh() {
    // Android's stock input command supports the alphanumeric base64 subset.
    for (;;) {
      const k=randomBytes(32);
      if (/^[A-Za-z0-9]{43}=$/.test(k.toString('base64'))) return k;
      k.fill(0);
    }
  }
  const key=fresh(), wrong=fresh(), safety=fresh();
  const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
  function db(stage:string){
    execFileSync('python3',['qa/pr15/db_snapshot.py','protected-'+stage],{stdio:'inherit'});
    const value=JSON.parse(fs.readFileSync(out+'/protected-'+stage+'.json','utf8'));
    assert.equal(value.integrity,'ok');
    assert.deepEqual(value.foreignKeys,[]);
    return value;
  }
  function evidence(stage:string) {
    fs.writeFileSync(out+'/protected-stage.txt',stage);
    console.log('Protected backup stage',stage);
  }
  async function picker(mode:'export'|'reject'|'recover', keys:Buffer[]){
    evidence(mode);
    const rid='bkp-'+mode;
    await page.evaluate(({workspaceId,rid,mode})=>{
      const w=window as any, prior=w.__nasqoHybridReceive;
      w.__bkpReply=null;
      w.__nasqoHybridReceive=(raw:any)=>{
        const value=typeof raw==='string'?JSON.parse(raw):raw;
        if(value.requestId!==rid)return prior(raw);
        w.__bkpReply=value;w.__nasqoHybridReceive=prior;return true;
      };
      const action=mode==='export'?'backupWorkspace':'restoreLocalBackup';
      const payload=mode==='export'?{workspaceId,target:'local-prompt'}:{workspaceId};
      (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({
        protocolVersion:'1.0.0',kind:'request',action,payload,requestId:rid,idempotencyKey:rid}));
    },{workspaceId,rid,mode});
    const input=Buffer.concat(keys);
    try {
      const driver=spawnSync('python3',['qa/pr15/protected_picker.py',mode,'bkpqa.back'],
          {input,stdio:['pipe','inherit','inherit'],timeout:600000});
      assert.equal(driver.status,0);
    }finally{input.fill(0);}
    await page.waitForFunction(rid=>(window as any).__bkpReply?.requestId===rid,rid,{timeout:45000});
    const reply=await page.evaluate(()=>(window as any).__bkpReply);
    assert.equal(reply.ok,true);
    return reply.data;
  }
  function inspect(stage:'export'|'safety',secret:Buffer){
    evidence('verify-'+stage);
    const name=JSON.parse(fs.readFileSync(out+'/protected-'+stage+'-name.json','utf8'));
    assert.match(name,stage==='export'?/^nasqo-android-\d{4}-\d{2}-\d{2}\.encrypted\.back$/:
        /^nasqo-before-restore-\d+\.encrypted\.back$/);
    const paths=adb('shell',"find /storage/emulated/0 -path /storage/emulated/0/Android -prune -o -type f -name '"+name+"' -print")
        .split('\n').filter(path=>path.endsWith('/'+name));
    assert.equal(paths.length,1);
    const source=paths[0];
    assert.match(source,/^\/storage\/emulated\/0\/(?:[a-zA-Z0-9_.-]+\/)*nasqo-[0-9a-z.-]+$/);
    const bytes=execFileSync('adb',['exec-out','cat',source],{maxBuffer:16*1024*1024});
    const aad=Buffer.from('NASQO-DRIVE-BACKUP-V1');
    assert.ok(bytes.length>49 && bytes.subarray(0,21).equals(aad));
    assert.ok(!bytes.includes('QA Home Customer') && !bytes.includes(secret));
    const cipher=createDecipheriv('aes-256-gcm',secret,bytes.subarray(21,33));
    cipher.setAAD(aad);cipher.setAuthTag(bytes.subarray(33,49));
    const data=Buffer.concat([cipher.update(bytes.subarray(49)),cipher.final()]);
    const native=JSON.parse(data.toString('utf8'));
    assert.equal(native.format,'nasqo-android-backup-v1');
    assert.equal(hash(native.payload),native.sha256);
    const tables=JSON.parse(native.payload).tables;
    assert.ok(tables.accounts.some((a:any)=>a.id===customer.id));
    assert.equal(tables.accounts.some((a:any)=>a.name==='BKP destination only'),stage==='safety');
    assert.equal(tables.ledger_entries.find((e:any)=>e.id==='bkp-sale')?.amount,12);
    data.fill(0);
    return {source,sha256:hash(bytes)};
  }
  try{
    assert.ok(!key.equals(wrong)&&!key.equals(safety));
    await command(page,'createLedgerEntry',{workspaceId,payload:{
      id:'bkp-sale',accountId:customer.id,accountName:customer.name,kind:'invoice',invoiceContent:'free',
      payment:'credit',direction:'debit',currency:'ريال',amount:12,entryDate:'2024-02-28',entryNumber:501,
      lines:[{itemName:'BKP service',unit:'خدمة',quantity:1,price:12,total:12}]}});
    await command(page,'saveWorkspaceSettings',{workspaceId,updates:{closedUntilDate:'2024-02-29'}});
    const before=db('source');
    assert.equal((await picker('export',[key])).saved,true);
    const original=inspect('export',key);
    const target=(sdk==='30'?'/sdcard/':'/sdcard/Download/')+'bkpqa.back';
    adb('shell','test','!','-e',target);
    adb('shell','cp',original.source,target);
    assert.equal(adb('shell','sha256sum',target).split(/\s+/)[0],original.sha256);
    adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+target);
    const added=await command(page,'saveAccount',{workspaceId,payload:{
      name:'BKP destination only',category:'clients',currency:'ريال',isCashAccount:false}});
    assert.ok(added.snapshot.accounts.some((a:any)=>a.name==='BKP destination only'));
    const destination=db('destination');
    assert.notEqual(destination.tables.accounts.sha256,before.tables.accounts.sha256);
    const rejected=await picker('reject',[wrong]);
    assert.equal(rejected.cancelled,true);
    assert.notEqual(rejected.nativeRestored,true);
    assert.deepEqual(db('after-wrong-key').tables,destination.tables);
    const restored=await picker('recover',[key,safety]);
    assert.equal(restored.nativeRestored,true);
    assert.equal(restored.restoreMode,'operational');
    const verifiedSafety=inspect('safety',safety);
    evidence('restart');
    await browser.close();
    adb('shell','am','force-stop',pkg);
    adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
    ({browser,page}=await connect());
    await page.waitForFunction(()=>!!(window as any).__nasqoHybridReady,null,{timeout:45000});
    const state=await command(page,'getSnapshot',{workspaceId});
    assert.equal(state.workspace.closedUntilDate,'2024-02-29');
    assert.equal(state.ledger.find((e:any)=>e.id==='bkp-sale')?.amount,12);
    assert.ok(!state.accounts.some((a:any)=>a.name==='BKP destination only'));
    const reopened=db('reopened');
    const verified=['accounts','ledger_entries','journal_entries','journal_lines','invoice_lines','stock_movements','sync_outbox'];
    for(const table of verified) {
      assert.ok(before.tables[table]);
      assert.deepEqual(reopened.tables[table],before.tables[table]);
    }
    assert.ok(reopened.tables.journal_lines.rows>=2);
    const businessState=(s:any)=>Object.fromEntries(Object.entries(s.stateEvidence)
      .filter(([key])=>key!=='hybridUiPreferences'));
    assert.deepEqual(businessState(reopened),businessState(before));
    for (const table of Object.keys(before.tables)) {
      if (table!=='erp_state') assert.deepEqual(reopened.tables[table],before.tables[table]);
    }
    const ui=(s:any)=>s.stateEvidence.hybridUiPreferences;
    const uiPreferenceValueChanged=ui(reopened)?.value!==ui(before)?.value;
    const uiSavedAtChanged=ui(reopened)?.updated!==ui(before)?.updated;
    const result={sdk,source:process.env.APP_SHA,apk:process.env.APK_SHA,exportSha256:original.sha256,
      safetySha256:verifiedSafety.sha256,businessStateUnchanged:true,uiPreferenceValueChanged,uiSavedAtChanged,verifiedAesGcmCopies:2,wrongKeyRejected:true,
      unchangedRejectedTables:Object.keys(destination.tables).length,verifiedAfterRestart:verified,
      amount:12,closedUntilDate:state.workspace.closedUntilDate,integrity:reopened.integrity,foreignKeys:reopened.foreignKeys};
    fs.writeFileSync(out+'/protected-acceptance.json',JSON.stringify(result,null,2));
    evidence('accepted');
  }finally{key.fill(0);wrong.fill(0);safety.fill(0);}
} catch {
  throw new Error('Protected backup QA failed. See protected-stage.txt and sanitized selector progress.');
} finally {await browser.close().catch(()=>{});}
