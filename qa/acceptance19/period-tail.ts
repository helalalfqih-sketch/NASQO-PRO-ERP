  // FISC-001: exercise the actual React voucher form, WebView and Flutter SQLite.
  const save = (name:string, data:unknown) =>
    fs.writeFileSync(out+'/'+name+'.json',JSON.stringify(data,null,2));
  const snapshot = (name:string) => {
    execFileSync('python3',['qa/pr15/db_snapshot.py',name],{stdio:'inherit',timeout:90000});
    const result=JSON.parse(fs.readFileSync(out+'/'+name+'.json','utf8'));
    assert.equal(result.integrity,'ok');
    assert.deepEqual(result.foreignKeys,[]);
    assert(result.tables.ledger_entries && result.tables.journal_lines && result.tables.erp_state);
    return result;
  };
  const capture = (name:string) => fs.writeFileSync(out+'/'+name+'.png',
    execFileSync('adb',['exec-out','screencap','-p'],{timeout:20000,maxBuffer:32*1024*1024}));
  const restart = async () => {
    await browser.close();
    adb('shell','am','force-stop',pkg);
    adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
    ({browser,page}=await connect());
    page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>!!(window as any).__nasqoHybridReady,undefined,{timeout:30000});
  };
  assert(['30','36'].includes(sdk));
  const today = new Date((Number(adb('shell','date','+%s'))+3*3600)*1000).toISOString().slice(0,10);
  assert.equal(initial.workspace.businessProfile?.timezone ?? 'Asia/Aden','Asia/Aden');
  const cashboxId=initial.cashboxes.find((b:any)=>b.currencyCode==='ريال' && b.isActive!==false && b.state!==0)?.id;
  assert(Number.isInteger(cashboxId) && cashboxId>0);
  // Positive control on the same day, party, cashbox and kind before closing the date.
  const controlId='qa-fiscal-ui-control';
  const control=await command(page,'createLedgerEntry',{workspaceId,payload:{
    id:controlId,accountId:customer.id,accountName:customer.name,entryNumber:501,kind:'voucher',
    direction:'credit',amount:12,entryDate:today,currency:'ريال',payment:'cash',cashboxId,
  }});
  assert.equal(control.entry.id,controlId);
  await command(page,'saveWorkspaceSettings',{workspaceId,updates:{closedUntilDate:today}});
  await restart();
  await expectFreshHome(page);
  const loaded=await command(page,'getSnapshot',{workspaceId});
  assert.equal(loaded.workspace.closedUntilDate,today);
  assert.equal(loaded.ledger.length,1);
  assert.equal(loaded.ledger[0].id,controlId);
  // Observe native acknowledgements passively. Forward every message unchanged.
  await page.evaluate(()=>{
    const w=window as any, prior=w.__nasqoHybridReceive;
    if(typeof prior!=='function') throw new Error('Missing native response receiver');
    const audit=w.__periodUiAudit={responses:[] as any[],notifications:[] as string[]};
    w.__nasqoHybridReceive=(raw:any)=>{
      const value=typeof raw==='string' ? JSON.parse(raw) : raw;
      if(value?.kind==='response' && ['recordRecentAction','createLedgerEntry'].includes(value.action)) {
        audit.responses.push({action:value.action,requestId:value.requestId,ok:value.ok,error:value.error});
      }
      return prior(raw);
    };
    new MutationObserver(()=>{
      const toast=document.querySelector('.app-toast')?.textContent;
      if(toast && !audit.notifications.includes(toast)) audit.notifications.push(toast);
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
  });
  await page.getByTestId('home-action-receipt').click();
  const form=page.getByTestId('transaction-modal');
  await expect(form).toBeVisible({timeout:20000});
  await expect(form.getByRole('radio',{name:'له',exact:true})).toBeChecked();
  await expect(form.getByRole('radio',{name:'نقدية',exact:true})).toBeChecked();
  const trigger=form.getByTestId('transaction-account-trigger');
  await trigger.click();
  await page.getByTestId('transaction-account-search').fill(customer.name);
  const accountOption=page.getByRole('option').filter({hasText:customer.name});
  await expect(accountOption).toHaveCount(1);
  await accountOption.click();
  await expect(trigger).toContainText(customer.name);
  const box=form.getByLabel('صندوق النقد',{exact:true});
  await box.selectOption(String(cashboxId));
  await expect(box).toHaveValue(String(cashboxId));
  const amount=form.getByTestId('transaction-amount');
  await amount.fill('37');
  await form.locator('#transaction-modal-title').click();
  await expect(amount).toHaveValue('37');
  const submit=form.getByRole('button',{name:'حفظ',exact:true});
  const reason=form.getByTestId('transaction-amount-error');
  await expect(submit).toBeEnabled();
  await expect(reason).toHaveCount(0);
  // Snapshot after the legitimate recent-action preference has been saved.
  await page.waitForFunction(()=>(window as any).__periodUiAudit.responses.some(
    (r:any)=>r.action==='recordRecentAction' && r.ok===true),undefined,{timeout:20000});
  const before=snapshot('fiscal-ui-before');
  assert.equal(before.sourceLedger.length,1);
  assert.equal(before.sourceLedger[0].id,controlId);
  assert.equal(before.sourceLedger[0].amount,12);
  assert(before.tables.journal_lines.rows>=2);
  capture('fiscal-ui-filled');
  // No direct bridge write is performed for the attempted posting.
  await submit.click();
  await expect(reason).toBeVisible({timeout:30000});
  await reason.scrollIntoViewIfNeeded();
  await expect(reason).toBeInViewport();
  const message=await reason.innerText();
  capture('fiscal-ui-rejection');
  const audit=await page.evaluate(()=>(window as any).__periodUiAudit);
  save('fiscal-ui-response',{today,message,audit});
  const after=snapshot('fiscal-ui-after');
  assert.deepEqual(after.tables,before.tables,'Rejecting the receipt must leave every stored table unchanged');
  const responses=audit.responses.filter((r:any)=>r.action==='createLedgerEntry');
  assert.equal(responses.length,1);
  const reply=responses[0];
  assert(reply.requestId);
  assert.equal(reply.ok,false);
  assert.equal(reply.error.code,'VALIDATION_ERROR');
  assert.equal(reply.error.retryable,false);
  assert.equal(reply.error.message,message);
  assert.match(message,/فترة مالية مغلقة/);
  assert(message.includes('الفترة مغلقة حتى '+today) && message.includes('تاريخ المستند '+today));
  assert(!audit.notifications.some((text:string)=>/تم حفظ السند|بنجاح|حُفظ السند/.test(text)));
  await expect(form).toBeVisible();
  await expect(trigger).toContainText(customer.name);
  await expect(box).toHaveValue(String(cashboxId));
  await expect(amount).toHaveValue('37');
  await expect(submit).toBeEnabled();
  // One readable explanation, no duplicate toast, no clipped date, and a reachable Save target.
  assert(!audit.notifications.some((value:string)=>value.includes("فترة مالية مغلقة")));
  await expect(reason.locator('bdi[dir="ltr"]')).toHaveCount(2);
  const dateRects=await reason.locator('bdi').evaluateAll(nodes=>nodes.map(node=>{
    const rect=node.getBoundingClientRect();
    return {text:node.textContent,dir:getComputedStyle(node).direction,left:rect.left,right:rect.right,
       lines:node.getClientRects().length,viewport:window.innerWidth};
  }));
  assert(dateRects.every(d=>d.text===today && d.dir==='ltr' && d.lines===1 && d.left>=0 && d.right<=d.viewport));
  await expect(submit).toBeInViewport();
  const checkTarget=()=>submit.evaluate(btn=>{
    const r=btn.getBoundingClientRect();
    const centre=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return {reachable:!!centre && btn.contains(centre),top:r.top,bottom:r.bottom,
      layout:innerHeight,visual:visualViewport?.height,offset:visualViewport?.offsetTop};
  });
  const afterReject=await checkTarget();
  assert(afterReject.reachable);
  await amount.focus();
  await expect(amount).toBeFocused();
  await page.waitForTimeout(600);
  const focused=await checkTarget();
  capture('fiscal-ui-focused');
  save('receipt-layout',{dateRects,afterReject,focused});
  assert(focused.reachable);
  for (const sample of [afterReject, focused]) {
    assert(sample.top >= (sample.offset ?? 0) && sample.bottom <= (sample.visual ?? sample.layout) + (sample.offset ?? 0));
  }
  await expect(amount).toBeInViewport({ratio:1});
  await expect(amount).toHaveValue('37');
  await restart();
  const reopened=await command(page,'getSnapshot',{workspaceId});
  assert.equal(reopened.workspace.closedUntilDate,today);
  assert.deepEqual(reopened.ledger,loaded.ledger);
  assert.deepEqual(reopened.cashboxes,loaded.cashboxes);
  const final=snapshot('fiscal-ui-reopened');
  assert.deepEqual(final.sourceLedger,before.sourceLedger);
  for(const table of ['ledger_entries','journal_lines','inventory_items','accounts','journal_entries']){
    assert(before.tables[table],table+' must exist');
    assert.deepEqual(final.tables[table],before.tables[table],'Restart changed '+table);
  }
  assert.deepEqual(errors,[]);
  const verdict={passed:true,source:process.env.APP_SHA,apk:process.env.APK_SHA,sdk,today,
    controlId,controlAmount:12,attemptedAmount:37,origin:'React home-action-receipt > transaction-modal > Save',
    message,reply,unchangedTables:Object.keys(before.tables).length,retainedInputs:true,
    persistedLedgerCount:final.sourceLedger.length,integrity:final.integrity,foreignKeys:final.foreignKeys};
  save('fiscal-ui-acceptance',verdict);
  console.log(JSON.stringify(verdict));
} catch(error) {
  diagnostics();
  fs.writeFileSync(out+'/fiscal-ui-error.txt',String(error)+'\n'+JSON.stringify(errors));
  fs.writeFileSync(out+'/fiscal-ui-error.html',await page.content().catch(()=>''));
  throw error;
} finally {await browser.close().catch(()=>{});}
