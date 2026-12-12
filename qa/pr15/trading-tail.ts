  // This tail follows the unmodified first-run wizard and customer creation.
  const warehouseId = initial.warehouses[0]?.id;
  const cashboxId = initial.cashboxes.find((b:any)=>b.currencyCode==='ريال' && b.isActive!==false)?.id;
  assert.ok(warehouseId && Number.isInteger(cashboxId));
  const {account:vendor} = await command(page,'saveAccount',{workspaceId,payload:{
    name:'QA Trading Vendor',category:'purchases',currency:'ريال',isCashAccount:false,
  }});
  const {item} = await command(page,'createInventoryItem',{workspaceId,payload:{
    name:'QA Trading Item',sku:'QA-TRADE',warehouseId,unit:'حبة',quantity:0,avgCost:0,
  }});
  const day=new Date((Number(adb('shell','date','+%s'))+3*3600)*1000).toISOString().slice(0,10);
  const write=(name:string,data:any)=>fs.writeFileSync(out+'/trading-'+name+'.json',JSON.stringify(data,null,2));
  const state=()=>JSON.parse(execFileSync('python3',['qa/pr15/trading-check.py'],{encoding:'utf8',timeout:60000}));
  // The production transport differentiates a new request ID from the same
  // operation token. Verify both the request response and persisted receipt.
  const send=async (payload:any)=>page.evaluate(({payload,workspaceId})=>new Promise<any>((resolve,reject)=>{
    const w=window as any, prior=w.__nasqoHybridReceive;
    const requestId='trading-'+Date.now()+'-'+Math.random().toString(36).slice(2);
    const timer=setTimeout(()=>{w.__nasqoHybridReceive=prior;reject(new Error('Trading request timed out'));},30000);
    w.__nasqoHybridReceive=(raw:any)=>{
      const r=typeof raw==='string'?JSON.parse(raw):raw;
      if(r.requestId!==requestId)return prior(raw);
      clearTimeout(timer);w.__nasqoHybridReceive=prior;
      if(r.ok)resolve(r.data);else reject(new Error(JSON.stringify(r.error)));
      return true;
    };
    (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',
      kind:'request',requestId,action:'createLedgerEntry',payload:{workspaceId,payload},idempotencyKey:'trading:'+payload.id}));
  }),{payload,workspaceId});
  const invoice=(id:string,sale:boolean,cash:boolean,quantity:number,price:number,discount=0,tax=0)=>{
    const party=sale?customer:vendor,net=quantity*price-discount;
    return {id,kind:'invoice',invoiceContent:'items',entryDate:day,accountId:party.id,accountName:party.name,
      warehouseId,currency:'ريال',direction:sale?'debit':'credit',payment:cash?'cash':'credit',
      ...(cash?{cashboxId}:{}),amount:Math.round((net+tax)*100)/100,taxAmount:tax,taxRateBps:tax?1000:0,
      lines:[{inventoryItemId:item.id,itemName:item.name,quantity,price,discount,total:net,unitNum:1}]};
  };
  const linked=(id:string,originalInvoiceId:string,quantity:number)=>({id,kind:'return',entryDate:day,
    originalInvoiceId,returnLines:[{itemId:item.id,quantity}]});
  const voucher=(id:string,party:any,direction:string,amount:number)=>({id,accountId:party.id,kind:'voucher',
    direction,amount,entryDate:day,currency:'ريال',payment:'cash',cashboxId});
  const inputs=[
    invoice('buy',false,false,6,10,6,5.4), invoice('sell',true,false,4,15,4,5.6),
    invoice('buy-cash',false,true,2,13), linked('sell-return','sell',1), linked('buy-return','buy',1),
    invoice('sell-cash',true,true,1,20), voucher('receive',customer,'credit',12), voucher('pay',vendor,'debit',5),
  ];
  const amounts=[5940,6160,2600,1540,990,2000,1200,500];
  const quantity=[6,2,4,5,4,3,3,3];
  const rejected:string[]=[];
  const reject=async(label:string,payload:any)=>{
    const before=state();
    await assert.rejects(()=>send(payload),/"code":"VALIDATION_ERROR"/);
    assert.deepEqual(state(),before,label+' mutated persisted records');
    rejected.push(label);
  };
  for(const [n,input] of inputs.entries()){
    const {entry,snapshot}=await send(input);
    assert.equal(entry.id,input.id);
    assert.equal(entry.entryNumber,1001+n);
    assert.equal(entry.amount,amounts[n]/100);
    assert.equal(snapshot.inventory.find((x:any)=>x.id===item.id).quantity,quantity[n]);
    if(input.id==='buy'){
      const first=state();
      assert.equal((await send(input)).entry.entryNumber,entry.entryNumber);
      assert.deepEqual(state(),first);
      await reject('conflicting-token',invoice('buy',false,false,7,10));
      await reject('insufficient-stock',invoice('overdraw',true,false,7,15));
      await reject('duplicate-number',{...invoice('duplicate',true,false,1,15),entryNumber:1001});
    }
    if(input.id==='sell-return') await reject('cumulative-excess',linked('too-many','sell',4));
  }
  const final=state();
  write('before-restart',final);
  const r=final.roles, cash=r['cashbox:'+cashboxId], c=customer.id, v=vendor.id;
  assert.ok(cash && r.inventory && r.revenue && r.cost && r.inputTax && r.outputTax);
  const dr=(a:string,minor:number)=>[a,minor,0],cr=(a:string,minor:number)=>[a,0,minor];
  const expected=[
    [cr(v,5940),dr(r.inventory,5400),dr(r.inputTax,540)],
    [dr(c,6160),cr(r.revenue,5600),cr(r.outputTax,560),dr(r.cost,3600),cr(r.inventory,3600)],
    [cr(v,2600),dr(r.inventory,2600),dr(v,2600),cr(cash,2600)],
    [cr(c,1540),dr(r.revenue,1400),dr(r.outputTax,140),cr(r.cost,900),dr(r.inventory,900)],
    [dr(v,990),cr(r.inventory,900),cr(r.inputTax,90)],
    [dr(c,2000),cr(r.revenue,2000),dr(r.cost,1100),cr(r.inventory,1100),cr(c,2000),dr(cash,2000)],
    [cr(c,1200),dr(cash,1200)],[dr(v,500),cr(cash,500)],
  ];
  const inventory=[
    [0,6,0,5400,5400,1000,600,null],[6,2,5400,1800,3600,1500,400,null],
    [2,4,1800,4400,2600,1300,0,null],
    // The intervening purchase changes WAC to 11. Original sale cost must remain 9.
    [4,5,4400,5300,900,1500,100,'sell'],[5,4,5300,4400,900,1000,100,'buy'],
    [4,3,4400,3300,1100,2000,0,null],
  ] as const;
  const sorted=(legs:any[])=>legs.map(x=>JSON.stringify(x)).sort();
  const postings:Record<string,number[]>={};
  assert.equal(Object.keys(final.docs).length,8);
  assert.equal(Object.keys(final.stock).length,6);
  assert.equal(final.operationCount,8);
  for(const [n,input] of inputs.entries()){
    const d=final.docs[input.id];
    assert.equal(d.day,day);
    assert.equal(d.amount,amounts[n]/100);
    assert.equal(d.number,1001+n);
    assert.equal(d.account,[v,c,v,c,v,c,c,v][n]);
    assert.equal(d.kind,['invoice','invoice','invoice','returnEntry','returnEntry','invoice','voucher','voucher'][n]);
    assert.equal(d.direction,['credit','debit','credit','credit','debit','debit','credit','debit'][n]);
    assert.equal(d.payment,[2,5,6,7].includes(n)?'cash':'credit');
    assert.deepEqual(sorted(d.legs),sorted(expected[n]),input.id+' posting');
    for(const [account,debit,credit] of d.legs){
      const pair=postings[account]??=[0,0]; pair[0]+=debit;pair[1]+=credit;
    }
    if(n<6){
      const [before,after,opening,closing,cost,price,discount,original]=inventory[n];
      assert.deepEqual(final.stock[input.id],{item:item.id,before,after,opening,closing,cost,price,discount,
        original,delta:after-before,operation:'trading:'+input.id});
    }
  }
  assert.deepEqual(final.cashboxes,{'buy-cash':cashboxId,'sell-cash':cashboxId,receive:cashboxId,pay:cashboxId});
  assert.equal(final.quantity,3);assert.equal(final.avgCost,11);
  const turnover=[0,1].map(i=>Object.values(postings).reduce((a,p)=>a+p[i],0));
  const closing=[0,1].map(i=>Object.values(postings).reduce((a,p)=>a+Math.max(0,p[i]-p[1-i]),0));
  assert.deepEqual(turnover,[31130,31130]);
  assert.deepEqual(closing,[11070,11070]);
  await browser.close();adb('shell','am','force-stop',pkg);adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
  ({page,browser}=await connect());
  page.on('pageerror',e=>errors.push(e.message));
  await expectFreshHome(page);
  const revived=await command(page,'getSnapshot',{workspaceId});
  assert.equal(revived.ledger.length,8);
  for (const [n,input] of inputs.entries()){
    const d=revived.ledger.find((x:any)=>x.id===input.id);
    assert.equal(d.amount,amounts[n]/100);
    assert.deepEqual(sorted(d.journalLines.map((l:any)=>[l.accountId,l.debitMinor,l.creditMinor])),sorted(expected[n]));
    if(n<6)assert.equal(d.stockCostMinor,inventory[n][4]);
  }
  assert.equal((await send(inputs[3])).entry.entryNumber,1004);
  const after=state();
  write('after-restart',after);
  assert.deepEqual(after,final);
  await page.getByRole('button',{name:'فتح القائمة',exact:true}).click();
  await page.locator('.drawer-sections').getByRole('button',{name:'القوائم المالية والأستاذ العام',exact:true}).click();
  const screen=page.getByTestId('erp-finance-screen');
  await screen.getByTestId('erp-finance-currency-select').selectOption('ريال');
  const table=screen.getByTestId('erp-trial-balance-card');
  await expect(table).toBeVisible({timeout:30000});
  const minor=(s:string)=>Math.round(Number(s.replace(/[٠-٩]/g,x=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(x))).replace(/[٬,\s]/g,'').replace('٫','.'))*100);
  const displayed=(await table.locator('.erp-summary-strip strong').allInnerTexts()).map(minor);
  assert.deepEqual(displayed,closing);
  for(const account of [customer,vendor]){
    const row=table.locator('tbody tr').filter({hasText:account.name});
    await expect(row).toHaveCount(1);
    assert.deepEqual([minor(await row.locator('td').nth(1).innerText()),minor(await row.locator('td').nth(2).innerText())],postings[account.id]);
  }
  assert.deepEqual(state(),final,'Viewing reports must not post');
  await page.screenshot({path:out+'/trading-trial-balance.png'});
  assert.deepEqual(errors,[]);
  write('acceptance',{sdk,source:process.env.APP_SHA,apk:process.env.APK_SHA,documents:inputs.map(x=>x.id),
    retries:['buy','sell-return'],rejected,turnover,closing,displayed,postings,stock:after.stock,
    quantity:after.quantity,avgCost:after.avgCost,preservedTables:Object.keys(after.tables).length,
    excludedPreference:'hybridUiPreferences',integrity:after.integrity,foreignKeys:after.foreignKeys});
} catch(error){
  diagnostics();fs.writeFileSync(out+'/trading-error.txt',String(error));
  await page.screenshot({path:out+'/trading-error.png'}).catch(()=>{});throw error;
} finally {await browser.close();}
