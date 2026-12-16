  const product='QA Android catalog', ev='device-evidence';
  const warehouseId=initial.warehouses[0]?.id;
  assert(warehouseId);
  const account=async(name:string,category:string)=>{
    const reply=await command(page,'saveAccount',{workspaceId,payload:{
      name,category,currency:'ريال',isCashAccount:false,openingBalance:0,
    }});
    return reply.snapshot.accounts.find((a:any)=>a.name===name);
  };
  const supplier=await account('QA supplier','purchases');
  const customer=await account('QA buyer','clients');
  assert(supplier && customer);
  phase('create card with no warehouse and no posting');
  await command(page,'createInventoryItem',{workspaceId,payload:{
    name:product,sku:'QA303',unit:'حبة',quantity:0,avgCost:0,minThreshold:0,
    defaultPurchasePrice:2500,sellingPrice:3500,currencyCode:'ريال',
  }});
  const empty=await command(page,'getSnapshot',{workspaceId});
  assert.equal(empty.inventory.length,1);
  assert.equal(empty.inventory[0].defaultPurchasePrice,2500);
  assert.equal(empty.inventory[0].sellingPrice,3500);
  assert.equal(empty.inventory[0].quantity,0);
  assert.equal(empty.inventory[0].avgCost,0);
  assert(!empty.inventory[0].warehouseId);
  assert.equal(empty.ledger.length,0);
  const itemId=empty.inventory[0].id;
  const today=await page.evaluate(()=>{
    const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Aden',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    return ['year','month','day'].map(t=>parts.find(p=>p.type===t)!.value).join('-');
  });
  const post=async(id:string,sale:boolean,q:number,price:number,num:number)=>{
    const partner=sale?customer:supplier;
    phase('post '+id);
    const payload={id,kind:'invoice',invoiceContent:'items',payment:'credit',
      direction:sale?'debit':'credit',accountId:partner.id,accountName:partner.name,
      currency:'ريال',amount:q*price,entryDate:today,entryNumber:num,documentNumber:id,warehouseId,
      lines:[{inventoryItemId:itemId,itemName:product,unit:'حبة',quantity:q,price,total:q*price}]};
    const result=await command(page,'createLedgerEntry',{workspaceId,payload});
    assert.equal(result.entry.id,id);
    assert.equal(result.entry.amount,q*price);
  };
  await post('qa303-buy',false,100,2400,3001);
  await post('qa303-sale',true,10,3200,3002);
  async function checkCard(safety=false) {
    const state=await command(page,'getSnapshot',{workspaceId});
    assert.equal(state.capabilities.localCatalogPurchasePrice,true);
    assert.equal(state.inventory.length,1);
    const row=state.inventory[0];
    assert.equal(row.id,itemId);
    assert.equal(row.warehouseId,warehouseId);
    assert.equal(row.defaultPurchasePrice,safety?2600:2500);
    assert.equal(row.sellingPrice,3500);
    assert.equal(row.quantity,safety?89:90);
    assert.equal(row.avgCost,2400);
    assert.equal(state.ledger.length,safety?3:2);
  }
  function verify(stage:string,source:string) {
    execFileSync('python3',['qa/catalog-native/verify.py',stage,source],{stdio:'inherit',timeout:40000});
  }
  async function visibleHome(stage:string,sales:number) {
    const start=Date.now();
    const current=page.getByTestId('flow-current');
    const active=current.getByTestId('dashboard-screen');
    await expect(current).toBeVisible({timeout:30000});
    if(!await active.count()) await current.getByRole('button',{name:'رجوع',exact:true}).first().click();
    await expect(active).toBeVisible({timeout:30000});
    assert(await active.evaluate(el=>!el.closest('[inert],[aria-hidden=true]')));
    await expectFreshHome(page);
    await expect(active.locator('.erp-home-error')).toHaveCount(0);
    await expect(active.getByText(/انتهت مهلة انتظار|تعذّر التحديث|تأخّر تحديث ملخص/)).toHaveCount(0);
    async function metric(name:string) {
      const raw=await active.getByTestId('home-kpi-'+name).locator('strong').innerText();
      return Number(raw.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632))
        .replace(/٫/g,'.').replace(/[^0-9.\-]/g,''));
    }
    await expect.poll(()=>metric('sales'),{timeout:30000}).toBe(sales);
    assert.equal(await metric('purchases'),240000);
    fs.appendFileSync(ev+'/home.jsonl',JSON.stringify({stage,sales:await metric('sales'),
      purchases:await metric('purchases'),observedMs:Date.now()-start})+'\n');
    await page.screenshot({path:ev+'/home-'+stage+'.png'});
  }
  async function restart(stage:string) {
    const oldPid=adb('shell','pidof',pkg);
    await browser.close();
    const image=capture(stage);
    verify(stage,image.dir);
    execFileSync('python3',['qa/audit06-native/device_start.py'],{stdio:'inherit',timeout:240000});
    ({browser,page}=await connect());
    const pid=adb('shell','pidof',pkg);
    assert(oldPid && pid && pid!==oldPid);
    await visibleHome(stage,32000);
    await checkCard();
    phase(stage+' cold restart verified');
  }
  await checkCard();
  await restart('source');
  phase('separate safety state with an additional sale and a changed default');
  await command(page,'updateInventoryItem',{workspaceId,itemId,updates:{defaultPurchasePrice:2600}});
  await post('qa303-destination',true,1,3200,3003);
  await checkCard(true);
  await page.getByRole('button',{name:'تحديث الرئيسية',exact:true}).click();
  await visibleHome('destination',35200);
  const name='qa-small.sqlite';
  const target=(sdk==='30'?'/sdcard/':'/sdcard/Download/')+name;
  adb('push',name,target);
  adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+target);
  fs.mkdirSync('home-android-evidence',{recursive:true});
  await page.getByTestId('home-nav-profile').click();
  await page.getByTestId('settings-tab-database').click();
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  phase('trigger restore in the operational React settings');
  const before=await page.evaluate(()=>performance.timeOrigin);
  await page.getByTestId('settings-restore-backup-btn').click();
  const {execFile}=await import('node:child_process');
  await new Promise<void>((resolve,reject)=>{
    const proc=execFile('python3',['qa/android-positive/positive_picker.py',name,'apply'],{timeout:420000},
      err=>err?reject(err):resolve());
    proc.stdout?.pipe(process.stdout);
    proc.stderr?.pipe(process.stderr);
  });
  await page.waitForFunction(start=>performance.timeOrigin!==start,before,{timeout:45000});
  await visibleHome('after-picker',32000);
  await checkCard();
  assert.deepEqual(errors,[]);
  const safe=JSON.parse(fs.readFileSync('home-android-evidence/safety-name-'+name+'.json','utf8'));
  assert.match(safe,/^nasqo-before-restore-\d+\.back$/);
  const files=adb('shell','find','/storage/emulated/0','-maxdepth','3','-type','f','-name',safe,'2>/dev/null','||','true').split('\n');
  assert.equal(files.length,1);
  assert(files[0].endsWith('/'+safe));
  adb('pull',files[0],'safety.back');
  verify('safety','safety.back');
  await restart('restored');
  await page.screenshot({path:ev+'/home-restarted.png'});
  fs.writeFileSync(ev+'/result.json',JSON.stringify({sdk,itemId,sha:process.env.AUDIT06_TARGET,ui:process.env.APK_SOURCE,errors,restored:true}));
  phase('catalog SQLite, restore and protected destination verified');
} catch(error){
  diagnostics();
  try { console.error((await page.locator('body').innerText({timeout:4000})).slice(0,1000)); } catch {}
  throw error;
} finally { await browser.close(); }
