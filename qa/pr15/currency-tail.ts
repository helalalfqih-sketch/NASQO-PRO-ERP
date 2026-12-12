  // Use the installed, supported React shell and real local posting bridge.
  const fixture=[
    {currency:'ريال',minor:1000,code:'sar',id:'qa-currency-sar',number:501,primary:'QA SAR debit',counter:'QA SAR credit'},
    {currency:'دولار',minor:200,code:'usd',id:'qa-currency-usd',number:502,primary:'QA USD debit',counter:'QA USD credit'},
  ];
  const day=adb('shell','date','-u','+%F');
  for(const row of fixture){
    const a=await command(page,'saveAccount',{workspaceId,payload:{name:row.primary,category:'clients',currency:row.currency,isCashAccount:false}});
    const b=await command(page,'saveAccount',{workspaceId,payload:{name:row.counter,category:'purchases',currency:row.currency,isCashAccount:false}});
    const saved=await command(page,'createLedgerEntry',{workspaceId,payload:{id:row.id,accountId:a.account.id,counterpartAccountId:b.account.id,kind:'simple-entry',direction:'debit',payment:'balance',currency:row.currency,exchangeRate:1,invoiceContent:'none',amount:row.minor/100,entryNumber:row.number,entryDate:day,details:'QA explicit same-currency posting'}});
    assert.equal(saved.entry.id,row.id);
  }
  await page.reload();await expectFreshHome(page);
  const evidence=()=>JSON.parse(execFileSync('python3',['qa/pr15/currency-journals.py'],{encoding:'utf8',timeout:60000}));
  const before=evidence();
  for(const row of fixture){
    const legs=before.legs.filter((leg:any)=>leg.id===row.id);
    assert.equal(legs.length,2);assert.equal(legs[0].currency,row.code);
    assert.deepEqual(legs.map((leg:any)=>[leg.name,leg.debit_minor,leg.credit_minor]).sort(),[[row.primary,row.minor,0],[row.counter,0,row.minor]].sort());
  }
  await page.getByRole('button',{name:'فتح القائمة',exact:true}).click();
  await page.locator('.drawer-sections').getByRole('button',{name:'القوائم المالية والأستاذ العام',exact:true}).click();
  const screen=page.getByTestId('erp-finance-screen');await expect(screen).toBeVisible({timeout:30000});
  const select=screen.getByTestId('erp-finance-currency-select');
  const table=screen.getByTestId('erp-trial-balance-card');
  const result:any[]=[];
  for(const row of fixture){
    await select.selectOption(row.currency);
    await expect(table).toBeVisible({timeout:30000});
    const debit=table.locator('tbody tr').filter({hasText:row.primary});
    const credit=table.locator('tbody tr').filter({hasText:row.counter});
    await expect(debit).toHaveCount(1);await expect(credit).toHaveCount(1);
    const toMinor=(s:string)=>Math.round(Number(s.replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[٬,\s]/g,'').replace('٫','.'))*100);
    const amounts=async(r:any)=>[toMinor(await r.locator('td').nth(1).innerText()),toMinor(await r.locator('td').nth(2).innerText())];
    assert.deepEqual(await amounts(debit),[row.minor,0]);assert.deepEqual(await amounts(credit),[0,row.minor]);
    const other=fixture.find(x=>x.currency!==row.currency)!;
    await expect(table.locator('tbody tr').filter({hasText:other.primary})).toHaveCount(0);
    await expect(table.locator('tbody tr').filter({hasText:other.counter})).toHaveCount(0);
    const summary=table.locator('.erp-summary-strip strong');assert.equal(await summary.count(),2);
    const totals=(await summary.allInnerTexts()).map(toMinor);
    assert.deepEqual(totals,[row.minor,row.minor]);
    await page.screenshot({path:out+'/currency-'+row.code+'.png'});
    result.push({currency:row.currency,minor:row.minor,totals,debit:await amounts(debit),credit:await amounts(credit)});
  }
  const after=evidence();assert.deepEqual(after,before,'Selecting currency must not change the financial journal');
  fs.writeFileSync(out+'/currency-acceptance.json',JSON.stringify({sdk,source:process.env.APP_SHA,apk:process.env.APK_SHA,sqlite:before,results:result},null,2));
} catch(error){
 diagnostics();fs.writeFileSync(out+'/currency-error.txt',String(error));await page.screenshot({path:out+'/currency-error.png'}).catch(()=>{});throw error;
} finally {await browser.close();}
