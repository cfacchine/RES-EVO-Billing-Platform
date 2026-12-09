/* Regression tests for the 2026-12-04 audit fixes (C1, C2, C4, M3). Run: node tools/tests/audit_fixes_test.js
   Loads EWS_Billing_WebApp.gs into a sandbox with small fakes of the Apps Script services. */
const fs=require('fs'), vm=require('vm'), path=require('path');
const SRC=fs.readFileSync(path.join(__dirname,'..','..','EWS_Billing_WebApp.gs'),'utf8');
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;} else {fail++; console.log('FAIL: '+m);} };

function fakeSheet(name,rows){ const data=rows.map(r=>r.slice());
  const sh={ getName:()=>name, getLastRow:()=>data.length, getLastColumn:()=>Math.max(...data.map(r=>r.length)), getMaxRows:()=>data.length+50,
    getRange(r,c,nr,nc){ nr=nr||1; nc=nc||1; return {
      getValues:()=>{ const o=[]; for(let i=0;i<nr;i++){ const row=[]; for(let j=0;j<nc;j++){ const v=(data[r-1+i]||[])[c-1+j]; row.push(v==null?'':v);} o.push(row);} return o; },
      getDisplayValues(){ return this.getValues().map(r=>r.map(String)); },
      getValue:()=>{ const v=(data[r-1]||[])[c-1]; return v==null?'':v; },
      setValue:(v)=>{ while(data.length<r) data.push([]); data[r-1][c-1]=v; },
      setValues:(vs)=>{ vs.forEach((row,i)=>row.forEach((v,j)=>{ while(data.length<r+i) data.push([]); data[r-1+i][c-1+j]=v; })); } }; },
    deleteRow(){ throw new Error('deleteRow must never be called'); }, _data:data };
  return sh; }
const HDR=['Invoice Date','Invoice #','PO Request #','PO #','Invoice Status','Signed','Operator','Pad / Location','Notes'];
function load(tabs,props){
  const P=Object.assign({},props||{}); let lockHeld=false;
  const ss={ getSheetByName:(n)=>tabs[n]||null, getSpreadsheetTimeZone:()=>'America/New_York' };
  const ctx={ console, Logger:{log(){}}, Date, JSON, Math, String, Number, Object, Array, RegExp,
    SpreadsheetApp:{ openById:()=>ss },
    PropertiesService:{ getScriptProperties:()=>({ getProperty:k=>P[k]==null?null:P[k], setProperty:(k,v)=>{P[k]=String(v);}, deleteProperty:k=>{delete P[k];}, getProperties:()=>P }) },
    LockService:{ getScriptLock:()=>({ tryLock:()=>{ if(lockHeld) return false; lockHeld=true; return true; }, releaseLock:()=>{ lockHeld=false; } }) },
    CacheService:{ getScriptCache:()=>({get(){return null;},put(){},putAll(){},getAll(){return {};}}) },
    Utilities:{ formatDate:(d,tz,f)=>{ const p=n=>('0'+n).slice(-2); return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate()); }, getUuid:()=>'u' },
    Session:{ getScriptTimeZone:()=>'America/New_York' }, ContentService:{ createTextOutput:t=>({setMimeType(){return t;}}), MimeType:{JSON:1} } };
  vm.createContext(ctx); vm.runInContext(SRC,ctx); ctx._P=P; ctx._setLock=v=>{lockHeld=v;}; return ctx; }

/* ---------- C1 ---------- */
{ const bt=fakeSheet('Billing Tracker',[HDR,
    ['11/24/2026','510087','EWS-POR-000051','EWS-PO-8009','Invoiced','','EQT','Polecat',''],
    ['12/3/2026','510089','EWS-POR-000055','EWS-PO-8341','Invoiced','','CNX','MAM15',''],
    ['12/3/2026','500506','EWS-POR-000057','EWSO-PO-4253','Invoiced','Yes','NNE','Sullivan',''],
    ['12/1/2026','','EWS-POR-000056','','Requested','','EQT','Porter','']]);
  const py=fakeSheet('Prior Years (2022-2025)',[HDR,['1/1/2025','51001','','','Paid','Yes','EQT','Old','']]);
  const g=load({'Billing Tracker':bt,'Prior Years (2022-2025)':py});
  let n=g.nextInvNums_(); ok(n['51']==='510090' && n['50']==='500507','next numbers from sheet: '+JSON.stringify(n));
  g._P.INV_HIGH_51='510095'; n=g.nextInvNums_(); ok(n['51']==='510096','high-water wins when higher');
  ok(g.invGuard_({inv:'510089',poReq:'EWS-POR-000055',unit:'755',operator:'CNX',location:'MAM15'})===null,'same job may re-save its own invoice #');
  const t=g.invGuard_({inv:'510089',poReq:'EWS-POR-000056',unit:'755',operator:'EQT',location:'Porter'});
  ok(t && t.next==='510096' && /already used/.test(t.msg),'another job is refused and told the next free #');
  ok(g.invGuard_({inv:'510096',poReq:'EWS-POR-000056',unit:'755'})===null,'a free number passes');
  ok(g.invGuard_({inv:'510089',poReq:'EWS-POR-55',unit:'755'})===null,'POR padding differences are the same job');
  g.bumpInvHigh_('510100'); ok(g._P.INV_HIGH_51==='510100','high-water bumps');
  g.bumpInvHigh_('510050'); ok(g._P.INV_HIGH_51==='510100','high-water never goes down');
  const f=g.findInvRowForJob_(g.SpreadsheetApp.openById(),{inv:'500506',poReq:'EWS-POR-000057'}); ok(f && f.row===4,'save finds this job\'s row');
}
/* ---------- M3: void, never delete ---------- */
{ const bt=fakeSheet('Billing Tracker',[HDR,
    ['12/1/2026','','EWS-POR-000056','','Requested','','EQT','Porter','old note'],
    ['12/3/2026','510089','EWS-POR-000055','EWS-PO-8341','Invoiced','','CNX','MAM15','']]);
  const g=load({'Billing Tracker':bt});
  const r=g.deleteDoc_({poReq:'EWS-POR-000056',by:'cfacchine@revolution-es.com',reason:'dup'});
  ok(r===2,'void returns the row'); ok(bt._data[1][4]==='Void','status set to Void'); ok(/^VOID \d{4}-\d\d-\d\d by cfacchine@revolution-es.com — dup\nold note$/.test(bt._data[1][8]),'void note keeps old note: '+JSON.stringify(bt._data[1][8]));
  ok(bt._data.length===3,'row count unchanged (no shift)');
  ok(g.deleteDoc_({poReq:'EWS-POR-000056'})===false,'a void row is not voided twice');
  ok(g.findRowByPoReq_(g.SpreadsheetApp.openById(),'EWS-POR-000056')===null,'lookups skip Void rows');
  ok(g.isVoid_('Void') && g.isVoid_(' void ') && !g.isVoid_('Invoiced'),'isVoid_');
  bt._data[2][4]='Void'; ok(g.invGuard_({inv:'510089',poReq:'EWS-POR-000055',unit:'755',operator:'CNX',location:'MAM15'})!==null,'a voided invoice # is never reused, even by its own job');
}
/* ---------- C2: reminders ---------- */
{ const g=load({});
  const today=new Date(2026,11,7,7);   // Mon 12/7
  const base={inv:'500503',sentDate:'2026-11-24',reminderSent:'No',lastReminder:'',sgnPdf:'',inboxFlag:''};
  let d=g.reminderDue_(base,{},today,{}); ok(d && d.mode==='send','plain 1st reminder sends on a Monday');
  d=g.reminderDue_(Object.assign({},base,{sgnPdf:'https://drive.google.com/file/d/x'}),{},today,{}); ok(d && d.skip==='signedIn','signed PDF filed → no reminder');
  d=g.reminderDue_(Object.assign({},base,{inboxFlag:'Signed PDF received — confirm'}),{},today,{}); ok(d && d.skip==='signedIn','Inbox flag → no reminder');
  d=g.reminderDue_(base,{'500503':{day:'2026-12-06'}},today,{}); ok(d && d.skip==='waiting','draft waiting still wins');
  ok(g.isHoliday_(new Date(2026,11,25,12)),'Dec 25 2026 is a holiday'); ok(g.isHoliday_(new Date(2027,0,1,12)),'Jan 1 2027 is a holiday');
  ok(g.isHoliday_(new Date(2026,10,26,12)),'Thanksgiving 2026 (11/26)'); ok(!g.isHoliday_(new Date(2026,11,7,12)),'Dec 7 is not');
  ok(g.isHoliday_(new Date(2027,6,5,12)),'July 4 2027 (Sun) observed Mon 7/5');
  d=g.reminderDue_(base,{},new Date(2026,11,25,7),{}); ok(d && d.skip==='held','send due on Christmas is held');
  d=g.reminderDue_(Object.assign({},base,{reminderSent:'Yes',lastReminder:'2026-11-29'}),{},new Date(2026,11,25,7),{}); ok(d && d.mode==='draft','repeat drafts still made on holidays');
  // customer replied → demoted to draft
  const me=['cfacchine@revolution-es.com'];
  const mk=(from,t,draft)=>({getFrom:()=>from,getDate:()=>new Date(t),isDraft:()=>!!draft});
  const orig={getDate:()=>new Date('2026-11-24T10:00:00'),getThread:()=>({getMessages:()=>[orig,mk('Ryan <ryan.poorman@evolutionws.com>','2026-11-26T09:00:00')]})};
  g.myAddresses_=()=>me; ok(g.customerReplied_(orig,me)===true,'customer reply detected');
  const orig2={getDate:()=>new Date('2026-11-24T10:00:00'),getThread:()=>({getMessages:()=>[orig2,mk('Morgan <mpuskarich@revolution-es.com>','2026-11-26T09:00:00'),mk('x@evolutionws.com','2026-11-20T09:00:00')]})};
  ok(g.customerReplied_(orig2,me)===false,'internal replies and older mail ignored');
}
/* ---------- C4: job lock ---------- */
{ const g=load({}); g.JOB_LOCK_WAIT_MS=0;
  let ran=0; ok(g.withJobLock_('x',()=>{ran++; return 'done';})==='done' && ran===1,'job runs when the lock is free');
  g._setLock(true); const m=g.withJobLock_('scanInbox',()=>{ran++;}); ok(ran===1 && /skipped/.test(m),'job skips when a save holds the lock');
  g._setLock(false);
  let mode=null; g.autopilotRun_=p=>{ mode=p; return {}; };
  g.autopilotRun({authMode:'FULL',triggerUid:'1'}); ok(mode===false,'time trigger (event object) runs for real, not as preview');
  g.autopilotRun(true); ok(mode===true,'autopilotPreview stays a dry run');
  g.autopilotRun(); ok(mode===false,'Run ▸ autopilotRun from the editor runs for real');
}
/* ---------- Show voided (2026-12-09) ---------- */
{ const sh=fakeSheet('Billing Tracker',[HDR,
    ['12/9/2026','','EWS-POR-000059','','Void','','EQT','Polecat','VOID 2026-12-09 - merged into EWS-POR-000061'],
    ['12/9/2026','','EWS-POR-000061','','Requested','','EQT','Pale Ale','']]);
  const g=load({'Billing Tracker':sh});
  const res=g.getSummary_();
  ok(res.rows.length===1 && res.rows[0].poReq==='EWS-POR-000061','summary rows still leave Void rows out');
  ok(Array.isArray(res.voided) && res.voided.length===1 && res.voided[0].poReq==='EWS-POR-000059','summary returns Void rows in a separate "voided" list');
  ok(/void/i.test(res.voided[0].invoiceStatus) && res.voided[0]._row===2,'voided record keeps its status and sheet row');
  ok(/^VOID 2026-12-09/.test(res.voided[0].voidNote) && !res.rows[0].voidNote,'voided record carries the VOID note line; live rows don\'t');
  ok(String(sh._data[1][4])==='Void','reading the summary never changes a Void row');
}
/* ---------- C5 ---------- */
ok(!/beusaenergy|mcf\.fund/i.test(SRC.replace(/accountspayableEWS@evolutionws\.com/g,'')),'no customer email addresses in the source (AP address for the Morgan rule excepted)');
console.log(pass+' passed, '+fail+' failed'); process.exit(fail?1:0);
