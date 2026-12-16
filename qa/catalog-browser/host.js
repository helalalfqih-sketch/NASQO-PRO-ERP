// Test-only Android transport. Test fixtures and replies never leave the browser context.
(function (snapshot) {
  const state = snapshot;
  const key = 'nasqo-ui-resume-v1:local-erp-workspace%3Aowner:home-summary';
  const history = JSON.parse(sessionStorage.getItem('qaHistory') || '[]');
  const restored = sessionStorage.getItem('qaReplaced') === '1';
  const isoDay = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Aden'}).format(new Date());
  state.ledger = [Object.assign({}, state.ledger[0], {
    id:'qa-current-purchase', amount:restored ? 240000 : 7600, postingStatus:'posted', entryDate:isoDay
  })];
  state.inventory = [];
  state.workspace.companyName = 'اختبار استعادة';
  state.workspace.whatsappPhone = '';
  state.capabilities = {...state.capabilities,localCatalogEditing:true,localStockPosting:true,localCatalogPurchasePrice:true};
  let pending = null;
  function report(event) {
    history.push({...event,at:Date.now(),restored,cachePresent:!!localStorage.getItem(key)});
    sessionStorage.setItem('qaHistory',JSON.stringify(history));
  }
  report({event:'start'});
  function reply(r,data) {
    window.__nasqoHybridReceive({protocolVersion:'1.0.0',kind:'response',requestId:r.requestId,action:r.action,ok:true,data,timestampMs:Date.now()});
  }
  window.NasqoHome = {postMessage(raw){
    const req=JSON.parse(raw);
    report({event:req.action,pending:!!pending});
    if (req.action==='restoreLocalBackup') {pending=req;return;}
    const data = req.action==='getSnapshot'?state:req.action==='getHomeDashboardInput'?{snapshot:state,cash:{cashboxes:[]}}:{ok:true};
    setTimeout(()=>reply(req,data),10);
  }};
  window.qaRespond = function(result) {
    if (!pending) throw Error('Restore was not requested');
    const req=pending;
    pending=null;
    report({event:result});
    if(result==='confirm') sessionStorage.setItem('qaReplaced','1');
    reply(req,result==='confirm'?{nativeRestored:true,restoreMode:'operational'}:{cancelled:true});
  };
})
