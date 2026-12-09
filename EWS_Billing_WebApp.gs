/* ==== VERSION 2026.10.16-1 · built 2026-10-16 · linkDriveFiles keeps a row's current link while that file is still on Drive, otherwise picks the NEWEST copy (it used to pick A→Z = the oldest date, which swapped POR-32/35/37/38 back to stale PO Requests); saving a document now really replaces the earlier copy (the old-copy search used the 6-digit POR # and missed the 5-digit file names, so superseded copies piled up); 0 · Inbox reads underscore names like "signed Invoice_500495.pdf"; reminder header line only shown past the original request; autopilot reminder drafts use the ONE reminder template (same as the site's Reminder button: plain text, "*** PLEASE SIGN AND RETURN ***", "{d} days outstanding" line, Chad's signature; no PAST DUE wording, no HTML banner); Gmail auto-file labels use the Billing labels (filed → Billing/History, needs review → Billing/Customer Replies) and PO Request drafts + sent get Billing/PO Requests; a customer reply whose PDF doesn't read as our invoice but whose subject / file name names a tracker invoice goes to review instead of being skipped (51334 signed return); Morgan's AP submission emails (to accountspayableEWS, cc Chad, invoice # + PO #) auto-mark Signed invoices Paid; a PDF named/laid out as a customer PO is judged as a PO even if it quotes our invoice #, and an unknown PO says 'not on the tracker'; emails the old subject-only scanner filed are re-verified; a customer's reply to our 'SIGN, DATE, and REPLY ALL' email counts as a signed return; summary sends PO Request + Invoice PDFs separately; 6-digit invoice #s (510078) recognised; 0 · Inbox opens each PDF before filing it as a customer PO / signed invoice (POR-37 fix); Gmail auto-file opens + verifies each PDF before filing (customer POs, signed invoices); Mark PO received works on rows with no invoice # ==== */
/*  ↑ Compare this line with the top of the file on GitHub before you paste/deploy. If they differ, you have an
    old copy. Anyone changing this file: bump CODE_VERSION + CODE_BUILT below AND this line (YYYY.MM.DD-n). */
var CODE_VERSION='2026.12.09-2', CODE_BUILT='2026-12-09';
function whatVersion(){ var v='EWS_Billing_WebApp.gs version '+CODE_VERSION+' (built '+CODE_BUILT+')'; Logger.log(v); return v; }   // Run ▸ whatVersion

/*************************************************************************************************
 * EWS BILLING — WEB APP BACKEND  (Google Apps Script)
 * Database for the REVO Billing Platform (index.html).
 *
 *  ALL data now lives in ONE master workbook: "EWS Billing Tracker" (BOOK_ID below).
 *    - Tracker rows  : tabs  "Billing Tracker"  (current) + "Prior Years (2022-2025)"  (history)
 *    - Rate cards    : tabs  "Billing Schedule 755" / "Billing Schedule 765"
 *    - Contacts      : tab   "Fleet Directory"
 *  Columns are detected BY HEADER NAME (robust to column moves). Paid = a "Paid" column OR
 *  Invoice Status = "Paid". Unit is read from "Billing Unit" text (…(765)/(755)) or the invoice prefix.
 *
 * ENDPOINTS
 *   GET  ?action=summary    → all tracker rows as JSON
 *   GET  ?action=schedule   → 755 / 765 rate cards
 *   GET  ?action=directory  → Fleet Directory
 *   GET  ?action=inspect    → detected header→column map + sample rows for each tracker tab (verification)
 *   GET  ?action=version    → {version, built} — which code the LIVE deployment is running
 *   POST {action:"po"|"invoice"|"update", payload}   → append / update the Billing Tracker tab
 *
 * DEPLOY:  Apps Script with access to the master workbook → Deploy → Web app → Execute as Me →
 *          Access Anyone → copy /exec into index.html CONFIG.EXEC_URL. Re-version on every edit.
 *************************************************************************************************/

var BOOK_ID  = '1dSmx19Gt14cJMYZdO-CDo41sM7KaFSYdbmq2pN3jJhA';   // master "EWS Billing Tracker" workbook
var TRK_TABS = ['Billing Tracker', 'Prior Years (2022-2025)'];   // read these for tracker rows
var WRITE_TAB= 'Billing Tracker';                                // new PO/invoice rows + edits go here
var SCH_755  = 'Billing Schedule 755', SCH_765 = 'Billing Schedule 765', DIRECTORY = 'Fleet Directory';
var LISTS_TAB= 'Lists';                                          // dropdown source: A=Operators, B=Category(Disc)
var LOG_TAB  = 'Access Log';                                     // sign-in audit log: Timestamp | Email | Name | Browser
var EMAIL_TAB= 'Email Lists';                                    // CC recipients per doc type: A=PO Request, B=Invoice, C=Reminder, D=Collections
var DRIVE_ROOT = '1U3dQyP_Il3aQzAcmBr5NyNzPVLmprqGJ';           // cfacchine-owned "EWS Billing" folder (sections: Invoice Request / PO Assigned / Invoice Signed / PO Requests). Was 1uMR9dqS52Z4ZqUAqmIaLzUqLhpmmtAZY (personal-account folder).

/* Gmail auto-file (#1, rewritten 2026-10-04): opens each PDF customers / the field send back (Drive OCR) and files it
   only once the document itself checks out — approved customer PO → 2 · Customer POs, signed invoice → 4 · Signed
   Invoices. Links it on the row and flags "… received — confirm"; NEVER flips PO / Signed / Paid. See scanInbox_. */
var INBOX = {
  LOG_TAB: 'Inbox Log',                   // every PDF it looked at: decision + reason (also the dedupe list)
  LOOKBACK_DAYS: 21,                      // scan mail received in the last N days
  EVERY_HOURS: 1,                         // trigger interval once installInboxScan has been run
  MAX_THREADS: 60,                        // threads per run (newest first)
  TIME_BUDGET_MS: 270000,                 // stop well inside the 6-min limit; the next run picks up the rest
  LABEL_FILED: 'Billing/History',          // thread had a PDF filed to Drive + linked on the tracker   (was "EWS Billing/Auto-filed")
  LABEL_REVIEW: 'Billing/Customer Replies', // thread has a PDF it couldn't confirm — open it yourself  (was "EWS Billing/Needs review")
  LABEL_POREQ: 'Billing/PO Requests'        // our own PO Request emails (drafts + sent), labelled each run
};

/* Email CC lists — one "Email Lists" tab controls who is CC'd on each document type. These defaults seed
   the tab the first time the app reads it (or Run ▸ seedEmailLists); after that the sheet is the source
   of truth. The "To" is always the fleet contact from the Fleet Directory tab. */
var DEFAULT_NOTIFY_CC = [];   // 2026-12-04: recipients live ONLY on the sheet's Email Lists tab (kept out of the public repo)
var DEFAULT_AR_CC     = [];
var EMAIL_COLS = [
  {key:'poReq',       label:'PO Request CC',  def:DEFAULT_NOTIFY_CC},
  {key:'invoice',     label:'Invoice CC',     def:DEFAULT_NOTIFY_CC},
  {key:'reminder',    label:'Reminder CC',    def:DEFAULT_NOTIFY_CC},
  {key:'collections', label:'Collections CC', def:DEFAULT_AR_CC}
];

/* column aliases (all lower-case) */
var A = {
  date:['invoice date','date','billing date'],
  inv:['invoice #','invoice','invoice number','inv #','inv#','invoice no'],
  unit:['billing unit','unit'],
  operator:['operator'],
  location:['pad','location','well','pad / location','pad/location'],
  disc:['category','disc','service','type','description'],
  amount:['amount billed','amount','total billed','billed','total','invoice amount'],
  signed:['signed'],
  paid:['paid'],
  status:['invoice status','status'],
  po:['po #','po#','customer po','customer po #'],
  poReq:['po request #','po request number','po request','po req #','po req','po request no'],
  reminder:['sent / reminders','sent/reminders','reminders','reminder sent','reminder'],
  notes:['notes','note'],
  lines:['line items','line items json','lineitems'],
  fleet:['fleet #','fleet'],
  cName:['supervisor','supervisor name'],
  cEmail:['supervisor email'],
  cPhone:['supervisor phone'],
  terms:['payment terms','terms'],
  paidDate:['date paid','paid date','paid on'],
  sentDate:['invoice sent date','sent date','date sent'],
  poReqPdf:['po request pdf','po request pdf link'],
  invPdf:['invoice pdf','invoice pdf link'],
  poPdf:['po assigned pdf','approved po pdf','customer po pdf'],   // approved customer-PO PDF (filed by Inbox auto-file)
  sgnPdf:['signed invoice pdf','signed pdf'],                      // signed-invoice PDF (filed by Inbox auto-file)
  inbox:['inbox','inbox flag','inbox status'],                    // "PO received — confirm" / "Signed — confirm"
  draft:['draft'],                                                 // ☆ dashboard star: invoice pre-built as a draft (no PO yet)
  stage:['stage'],                                                 // Pipeline column the row was last seen in (trackStages_)
  stageSince:['stage since','in stage since'],                     // ISO day the row entered that column
  lastContact:['last contact'],                                    // "✎ Note" on a Pipeline card: "YYYY-MM-DD · note" (every note also goes to the Contact Log tab)
  invThread:['invoice thread','invoice email thread'],             // Gmail thread of the original invoice email — every reminder replies in it
  lastReminder:['last reminder','last reminder sent'],             // day the last reminder email actually went out (read from Sent mail)
  remindersSent:['reminders sent','reminder count'],               // how many reminder emails have gone out for this invoice
  reminderDraft:['reminder draft']                                 // day a reminder draft was made that is still waiting in Gmail ▸ Drafts
};

/* ============================ AUTH (2026-09-26) ============================
   The page (index.html) is public, so it can hold no secret. Instead:
     1. The user signs in with Google on the page and gets a Google ID token.
     2. The page POSTs {action:'login', idToken} here. We verify it with Google (audience = our client ID,
        verified @revolution-es.com email, not expired) and hand back our OWN session token, HMAC-signed with a
        secret that lives only in Script Properties. Sessions last SESSION_HOURS.
     3. Every other GET (&s=<session>) and POST ({session}) must carry a valid session.
   Open without a session: GET version, GET pending (read-only feed for the Fleet Tracker), POST login.
   Enforcement is ON in code (AUTH_ENFORCE) so it ships with a normal deploy. Emergency bypass without a redeploy:
   Run ▸ authOff (sets Script Property AUTH_BYPASS=yes → allow but log). Run ▸ authOn clears the bypass. */
var AUTH_CLIENT_ID='356147624842-1m9p45pem87hcea3tcfb1e7t5gn8e2d8.apps.googleusercontent.com';
var AUTH_DOMAIN='revolution-es.com';
var SESSION_HOURS=12;
var AUTH_ENFORCE=true;
var OPEN_GET={version:1, pending:1};
function authOn(){ PropertiesService.getScriptProperties().deleteProperty('AUTH_BYPASS'); return 'auth enforced'; }
function authOff(){ PropertiesService.getScriptProperties().setProperty('AUTH_BYPASS','yes'); return 'auth BYPASSED (log only) — run authOn to restore'; }
function authEnforced_(){ return AUTH_ENFORCE && PropertiesService.getScriptProperties().getProperty('AUTH_BYPASS')!=='yes'; }
function sessionSecret_(){
  var pr=PropertiesService.getScriptProperties(), k=pr.getProperty('SESSION_SECRET');
  if(!k){ k=Utilities.getUuid()+Utilities.getUuid(); pr.setProperty('SESSION_SECRET',k); }
  return k;
}
function b64u_(bytesOrStr){ return Utilities.base64EncodeWebSafe(bytesOrStr).replace(/=+$/,''); }
function sign_(str){ return b64u_(Utilities.computeHmacSha256Signature(str, sessionSecret_())); }
function makeSession_(email){
  var exp=Date.now()+SESSION_HOURS*3600*1000, body=b64u_(JSON.stringify({e:email,x:exp}));
  return {session:body+'.'+sign_(body), email:email, exp:exp};
}
function readSession_(tok){
  tok=String(tok||''); var i=tok.indexOf('.'); if(i<1) return null;
  var body=tok.slice(0,i), sig=tok.slice(i+1); if(sign_(body)!==sig) return null;
  try{ var pad=body+'==='.slice((body.length+3)%4);
    var o=JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(pad)).getDataAsString()); }catch(e){ return null; }
  if(!o||!o.e||!(o.x>Date.now())) return null;
  return {email:o.e, exp:o.x};
}
function verifyGoogleIdToken_(idt){
  if(!idt) return null;
  var r=UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(idt),{muteHttpExceptions:true});
  if(r.getResponseCode()!==200) return null;
  var t=JSON.parse(r.getContentText()), email=String(t.email||'').toLowerCase();
  if(t.aud!==AUTH_CLIENT_ID) return null;
  if(t.iss!=='accounts.google.com' && t.iss!=='https://accounts.google.com') return null;
  if(String(t.email_verified)!=='true') return null;
  if(!email.endsWith('@'+AUTH_DOMAIN)) return null;
  if(!(Number(t.exp)*1000>Date.now())) return null;
  return {email:email, name:String(t.name||'')};
}
/* Returns null if allowed, or a JSON response to send back if not. */
function authGate_(tok, what){
  if(readSession_(tok)) return null;
  if(!authEnforced_()){ console.warn('AUTH (not enforced): unauthenticated '+what); return null; }
  return json_({ok:false, auth:'required', error:'Sign in required'});
}

function doGet(e){
  var a=(e&&e.parameter&&e.parameter.action)||'summary';
  if(!OPEN_GET[a]){ var deny=authGate_(e&&e.parameter&&e.parameter.s, 'GET '+a); if(deny) return deny; }
  if(a==='version')   return json_({version:CODE_VERSION, built:CODE_BUILT});
  if(a==='schedule')  return json_(getSchedule_());
  if(a==='directory') return json_(getDirectory_());
  if(a==='lists')     return json_(getLists_());
  if(a==='emails')    return json_(getEmails_());
  if(a==='inspect')   return json_(inspect_());
  if(a==='sheetstats') return json_(sheetStats_());
  if(a==='logins')    return json_(getLogins_(e));
  if(a==='bootstrap') return cachedJson_('boot', getBootstrap_, e);
  if(a==='orphanpdfs') return cachedJson_('orph', orphanPdfs_, e);
  if(a==='nextinv')   return json_(nextInvNums_());                       // C1: next free Invoice # per series, straight from the sheet (never cached)      // PO Request PDFs in Drive whose number isn't on the sheet (Leak Guard)
  if(a==='pending')   return cachedJson_('pend', getPending_, e);          // #10: small feed for the Fleet Tracker's Pending Invoices tab          // #3: schedule+directory+lists+emails in ONE call
  return cachedJson_('sum', getSummary_, e);                                   // #1: cached summary
}
/* ============================ SERVER CACHE (perf #1/#3, 2026-09-23) ============================
   Responses are cached in CacheService, keyed on the workbook's Drive "last modified" stamp plus a
   generation counter that every write through this web app bumps. Any change to the sheet — a save
   here, a trigger, or a hand edit in Google Sheets — changes the key, so stale data is never served.
   Values are chunked because CacheService caps each value at 100 KB. Add &fresh=1 to bypass. */
var CACHE_TTL = 21600;                // 6 h max; freshness comes from the key, not the TTL
var CHUNK = 80000;
function cacheStamp_(){
  var c=CacheService.getScriptCache(), gen=c.get('gen')||'0', mod='';
  try{ mod=String(DriveApp.getFileById(BOOK_ID).getLastUpdated().getTime()); }catch(e){ mod=String(Math.floor(Date.now()/60000)); }  // fallback: 1-min buckets
  return mod+'.'+gen;
}
function bustCache_(){ try{ var c=CacheService.getScriptCache(); c.put('gen', String(Date.now()), CACHE_TTL); }catch(e){} }
function cachePutBig_(key,str){
  var c=CacheService.getScriptCache(), parts={}, n=Math.ceil(str.length/CHUNK)||1;
  for(var i=0;i<n;i++) parts[key+'_'+i]=str.substr(i*CHUNK,CHUNK);
  parts[key+'_n']=String(n);
  try{ c.putAll(parts, CACHE_TTL); }catch(e){}
}
function cacheGetBig_(key){
  var c=CacheService.getScriptCache(), n=Number(c.get(key+'_n')||0); if(!n) return null;
  var ks=[]; for(var i=0;i<n;i++) ks.push(key+'_'+i);
  var got=c.getAll(ks), out=''; for(var j=0;j<n;j++){ if(got[ks[j]]==null) return null; out+=got[ks[j]]; }
  return out;
}
function cachedJson_(name, builder, e){
  var fresh = e && e.parameter && e.parameter.fresh;
  var key = name+'@'+cacheStamp_();
  if(!fresh){ var hit=cacheGetBig_(key); if(hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON); }
  var str=JSON.stringify(builder());
  cachePutBig_(key,str);
  return ContentService.createTextOutput(str).setMimeType(ContentService.MimeType.JSON);
}
/* #10: only what the Fleet Tracker needs — current-year invoices with an Invoice #, not paid and not signed. */
function getPending_(){
  var yr=Utilities.formatDate(new Date(),sheetTz_(),'yyyy'), rows=getSummary_().rows.filter(function(r){
    return r.inv && r.paid!=='Yes' && r.signed!=='Yes' && String(r.date||'').slice(0,4)===yr; });
  return { rows: rows.map(function(r){ return {inv:r.inv,date:r.date,amount:r.amount,fleet:r.fleet,operator:r.operator,location:r.location,
    disc:r.disc,notes:String(r.notes||'').split('\n')[0],pdfUrl:r.pdfUrl,paid:r.paid,signed:r.signed}; }) };
}
function getBootstrap_(){
  function safe(f){ try{ return f(); }catch(err){ return null; } }
  return { version:CODE_VERSION, built:CODE_BUILT, schedule:safe(getSchedule_), directory:safe(getDirectory_), lists:safe(getLists_), emails:safe(getEmails_), pipeOrder:safe(getPipeOrder_), porHigh:safe(getPorHigh_) };
}
/* Pipeline drag-and-drop order, shared by everyone. One Script Property per stage ("PIPE_ORDER_<stage>")
   holding a JSON list of card keys ("i:<invoice#>" or "r:<PO request#>"). Cards not in a list keep the default order. */
var PIPE_PREFIX='PIPE_ORDER_';
function getPipeOrder_(){
  var all=PropertiesService.getScriptProperties().getProperties(), out={};
  Object.keys(all).forEach(function(k){ if(k.indexOf(PIPE_PREFIX)===0){ try{ out[k.slice(PIPE_PREFIX.length)]=JSON.parse(all[k]); }catch(e){} } });
  return out;
}
function setPipeOrder_(p){
  var st=String(p.stage||''); if(!/^[a-z]{2,20}$/.test(st)) return false;
  var keys=(Array.isArray(p.keys)?p.keys:[]).map(function(k){ return String(k).slice(0,40); }).filter(Boolean);
  var props=PropertiesService.getScriptProperties();
  if(!keys.length){ props.deleteProperty(PIPE_PREFIX+st); return true; }
  var json=JSON.stringify(keys); while(json.length>8500 && keys.length){ keys.pop(); json=JSON.stringify(keys); }   // Script Property values cap at 9 KB
  props.setProperty(PIPE_PREFIX+st, json); return true;
}
function doPost(e){
  var T0=Date.now(), TM={};                                                    // per-step timings → "_ms" in the reply
  try{ var body=JSON.parse(e.postData.contents);
    if(body.action==='login'){                                                   // open: trade a Google ID token for a session
      var who=verifyGoogleIdToken_(body.idToken);
      if(!who) return json_({ok:false, auth:'rejected', error:'Google sign-in could not be verified for @'+AUTH_DOMAIN});
      try{ logLogin_({email:who.email, name:who.name, browser:(body.payload&&body.payload.browser)||''}); }catch(le){}
      var ses=makeSession_(who.email); return json_({ok:true, session:ses.session, email:ses.email, exp:ses.exp}); }
    var deny=authGate_(body.session, 'POST '+body.action); if(deny) return deny;
    var lock=LockService.getScriptLock();
    if(!lock.tryLock(20000)) return json_({ok:false, busy:true, error:'Another save is in progress. Nothing was written. Try again.'});
    TM.lock=Date.now()-T0;
    try{ if(body.action==='logLogin') return json_({ok:true,row:logLogin_(body.payload||{})});
         if(body.action==='po'||body.action==='invoice'||body.action==='save'){
           var pl=body.payload||{};
           if(body.action==='po' && !pl.force){ var g=poGuard_(pl,false); if(g) return json_({ok:false,dup:g,error:g.msg}); }   // duplicate PO Request guard (before any PDF is filed)
           if(body.action==='invoice'||(body.action==='save'&&pl.inv)){ var ig=invGuard_(pl); if(ig) return json_({ok:false,invTaken:ig,error:ig.msg}); }   // C1: an Invoice # belongs to one job (no force override)
           var t1=Date.now(), loc=(body.action==='save')?saveDoc_(pl):appendDoc_(pl,body.action);
           if(loc&&loc.dup) return json_({ok:false,dup:loc.dup,error:loc.dup.msg});
           if(body.action==='po'||(body.action==='save'&&!pl.inv)) bumpPorHigh_(pl.poReq);
           if(pl.inv) bumpInvHigh_(pl.inv);
           TM.write=Date.now()-t1; bustCache_(); var rowN=(loc&&loc.row)?loc.row:loc, tab=(loc&&loc.tab)?loc.tab:WRITE_TAB;
           var t2=Date.now(), rec=rowRecord_(tab,rowN); TM.readBack=Date.now()-t2; TM.total=Date.now()-T0;
           return json_({ok:true,row:rowN,rec:rec,_ms:TM}); }                     // #8: send back the saved row
         if(body.action==='quarantine'){ var qr=quarantinePdfs_(body.payload||{}); bustCache_(); return json_({ok:true,moved:qr.moved}); }
         if(body.action==='pipeorder'){ var okp=setPipeOrder_(body.payload||{}); if(okp) bustCache_(); return json_({ok:okp}); }
         if(body.action==='remind'){ var rr=remindAction_(body.payload||{}); if(rr&&rr.ok) bustCache_(); TM.total=Date.now()-T0; rr._ms=TM; return json_(rr); }
         if(body.action==='update'){ var pu=body.payload||{}, by=readSession_(body.session); if(by) pu.by=by.email; var ok=updateRow_(pu); if(ok) bustCache_(); TM.total=Date.now()-T0; return json_({ok:ok,_ms:TM}); }
         if(body.action==='delete'){ var dpl=body.payload||{}, dby=readSession_(body.session); if(dby) dpl.by=dby.email;   // M3: "delete" now VOIDS the row (kept on the sheet, number never reused)
           var dr=deleteDoc_(dpl); if(dr) bustCache_(); return json_({ok:!!dr,row:0,voided:!!dr,voidRow:(dr||0),tab:WRITE_TAB}); }
         if(body.action==='tidy' && body.payload && body.payload.confirm==='TIDY'){ var msg=tidyBillingTracker_(false); bustCache_(); return json_({ok:true,msg:msg}); }
         return json_({error:'unknown action'}); }
    finally{ lock.releaseLock(); }
  }catch(err){ return json_({error:String(err)}); }
}

/* ============================ SUMMARY ============================ */
function getSummary_(){
  var ss=SpreadsheetApp.openById(BOOK_ID), out=[], vd=[];
  TRK_TABS.forEach(function(name){
    var sh=ss.getSheetByName(name); if(!sh||sh.getLastRow()<2) return;
    var vals=sh.getRange(1,1,sh.getLastRow(),sh.getLastColumn()).getValues();
    var hr=trackerHeaderRow_(vals); if(hr<0) return; var m=hdr_(vals[hr]);
    var ci=mapCols_(m), dc=dateDisplayCols_(sh,ci,vals.length), recs=[];
    for(var r=hr+1;r<vals.length;r++){ var rec=summaryRow_(vals[r],ci,name,r+1,dispRow_(dc,r)); if(rec){ out.push(rec); recs.push([r,rec]); }
      else if(ci.status>=0 && isVoid_(g_(vals[r],ci.status))){ var vr=summaryRow_(vals[r],ci,name,r+1,dispRow_(dc,r),true); if(vr) vd.push(vr); } }   // Void rows: separate list, read-only on the site
    try{ trackStages_(sh,vals,hr,ci,recs); }catch(e){}                          // never let stage stamping break the summary
  });
  return { rows:out, voided:vd };                                               // 2026-12-09: "voided" feeds the Billing Tracker's Show voided toggle only
}

/* ============================ PIPELINE "DAYS IN STAGE" (2026-12-04) ============================
   Two columns at the end of the tracker header: "Stage" (PO Requested / PO Assigned / Invoiced / Reminded /
   Signed / Paid) and "Stage Since" (ISO day). Every summary build compares each row's live stage with the
   stored one; when it differs, the row is re-stamped with today. That catches every path that moves a row
   (site buttons, Inbox auto-file, autopilot, hand edits in Sheets) without hooking each write.
   First time a row is seen (Stage blank) it is seeded with the best date already on the row:
   PO Requested / PO Assigned → Invoice Date (POR date); Invoiced / Signed → Invoice Sent Date, else Invoice Date;
   Reminded → last autopilot log date, else Sent Date; Paid → Paid Date. Paid rows with no stored stage are skipped.
   Writes are aborted if the rows moved between the read and the write (a delete running at the same time). */
var STAGE_LABEL={porequested:'PO Requested',poassigned:'PO Assigned',invoiced:'Invoiced',reminded:'Reminded',signed:'Signed',paid:'Paid'};
function stageOf_(x){
  if(x.paid==='Yes') return 'paid';
  if(x.signed==='Yes') return 'signed';
  if(x.inv) return x.reminderSent==='Yes'?'reminded':'invoiced';
  if(x.po || x.poAssigned==='Yes') return 'poassigned';
  return 'porequested';
}
function stageKey_(s){ return String(s||'').toLowerCase().replace(/[^a-z]/g,''); }
function stageSeed_(st,x,logFn){
  if(st==='paid') return x.paidDate||x.sentDate||x.date;
  if(st==='reminded'){ var d=logFn()[String(x.inv||x.poReq||'').toLowerCase()]; if(d) return fmtDate_(d); }
  if(st==='invoiced'||st==='reminded'||st==='signed') return x.sentDate||x.date;
  return x.date;
}
function trackStages_(sh,vals,hr,ci,recs){
  if(!recs.length) return;
  var cS=ci.stage, cD=ci.stageSince;
  var today=isoDay_(new Date()), log=null, logFn=function(){ return log||(log=apLog_()); }, writes=[], moves=[];
  recs.forEach(function(p){
    var r=p[0], x=p[1], st=stageOf_(x);
    var curS=cS>=0?stageKey_(vals[r][cS]):'', curD=cD>=0?(x.stageSince||''):'';      // x.stageSince = the sheet's DISPLAYED day
    if(curS===st && curD){ x.stage=STAGE_LABEL[st]; x.stageSince=curD; return; }
    if(!curS && st==='paid') return;                                           // closed history: nothing to track
    var since = (curS && curS!==st) ? today : (curD || isoDay_(stageSeed_(st,x,logFn)) || today);
    if(curS && curS!==st) moves.push([String(x.inv||x.poReq||''), [x.operator,x.location].filter(String).join(' - '), x.unit, STAGE_LABEL[curS]||String(vals[r][cS]||''), STAGE_LABEL[st], curD, curD?dayDiff_(curD,new Date()):'']);
    x.stage=STAGE_LABEL[st]; x.stageSince=since;
    writes.push({r:r, s:STAGE_LABEL[st], d:since, k:[ci.inv>=0?String(vals[r][ci.inv]||''):'', ci.poReq>=0?String(vals[r][ci.poReq]||''):'']});
  });
  if(!writes.length) return;
  if(cS<0||cD<0){                                                              // first use: add the missing header cells at the end
    var lc=sh.getLastColumn();
    if(cS<0){ cS=lc; sh.getRange(hr+1,cS+1).setValue('Stage'); lc++; }
    if(cD<0){ cD=lc; sh.getRange(hr+1,cD+1).setValue('Stage Since'); }
    try{ delete HDR_MEMO_[sh.getName()]; }catch(e){}
  }
  var last=writes[writes.length-1].r, first=writes[0].r;                        // rows still where we read them?
  var kc=[ci.inv,ci.poReq].map(function(c){ return c>=0 ? sh.getRange(first+1,c+1,last-first+1,1).getValues() : null; });
  for(var i=0;i<writes.length;i++){ var w=writes[i];
    for(var j=0;j<2;j++) if(kc[j] && String(kc[j][w.r-first][0]||'')!==w.k[j]) return; }
  if(writes.length>25){                                                        // seeding: one write per column
    var n=vals.length-hr-1, colS=[], colD=[];
    for(var r=hr+1;r<vals.length;r++){ colS.push([cS<vals[r].length?vals[r][cS]:'']); var dv=cD<vals[r].length?vals[r][cD]:''; colD.push([dv]); }   // unchanged cells go back exactly as read
    writes.forEach(function(w){ colS[w.r-hr-1][0]=w.s; colD[w.r-hr-1][0]=w.d; });
    sh.getRange(hr+2,cS+1,n,1).setValues(colS); sh.getRange(hr+2,cD+1,n,1).setValues(colD);
  } else writes.forEach(function(w){ sh.getRange(w.r+1,cS+1).setValue(w.s); sh.getRange(w.r+1,cD+1).setValue(w.d); });
  if(moves.length) try{ stageLogAppend_(sh.getParent(),moves); }catch(e){}
}
/* Stage Log tab (2026-12-04): one row each time a job moves column — the history the monthly turnaround report reads. */
var STAGE_LOG_TAB='Stage Log';
function stageLogAppend_(ss,moves){
  var lg=ss.getSheetByName(STAGE_LOG_TAB), ts=Utilities.formatDate(new Date(),sheetTz_(),'yyyy-MM-dd HH:mm');
  if(!lg){ lg=ss.insertSheet(STAGE_LOG_TAB); lg.getRange(1,1,1,8).setValues([['Timestamp','Invoice # / PO Request #','Job','Unit','From','To','In "From" since','Days in "From"']]); lg.setFrozenRows(1);
    try{ lg.getRange(2,1,lg.getMaxRows()-1,1).setNumberFormat('@'); lg.getRange(2,7,lg.getMaxRows()-1,1).setNumberFormat('@'); }catch(e){} }   // keep stamps as literal text
  lg.getRange(lg.getLastRow()+1,1,moves.length,8).setValues(moves.map(function(m){ return [ts].concat(m); }));
}
function stageLogRows_(){
  var sh=SpreadsheetApp.openById(BOOK_ID).getSheetByName(STAGE_LOG_TAB); if(!sh||sh.getLastRow()<2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,8).getDisplayValues().map(function(r){
    return {ts:String(r[0]), key:String(r[1]), job:String(r[2]), unit:String(r[3]), from:String(r[4]), to:String(r[5]), since:String(r[6]), days:Number(r[7])||0}; });
}
/* One tracker row → the summary record the dashboard uses. _row/_tab let the dashboard patch a single record in place. */
function summaryRow_(v,ci,name,rowNum,dd,allowVoid){ dd=dd||{};
      var inv=g_(v,ci.inv), amt=g_(v,ci.amount), poReq=g_(v,ci.poReq);
      if(!inv && !amt && !poReq) return null;
      var status=String(g_(v,ci.status)||'');
      if(isVoid_(status) && !allowVoid) return null;                                      // M3: Void rows stay on the sheet, off the platform (allowVoid: the "voided" list only)
      var paid = (paid_(g_(v,ci.paid))==='Yes' || /paid|collected/i.test(status)) ? 'Yes':'No';
      var pk = parsePack_(g_(v,ci.lines));
      return { inv:String(inv||'').trim(), date:(dd.date||fmtDate_(g_(v,ci.date))), amount:Number(amt)||0,
        start:pk.start||'', end:pk.end||'',
        signed:x_(g_(v,ci.signed)), poReq:String(poReq||''), poAssigned: g_(v,ci.po)?'Yes':x_(g_(v,ci.poAssigned)),
        reminderSent:x_(g_(v,ci.reminder)), paid:paid, invoiceStatus:status,
        unit:unitText_(g_(v,ci.unit), inv), po:String(g_(v,ci.po)||''),
        operator:String(g_(v,ci.operator)||''), location:String(g_(v,ci.location)||''), disc:String(g_(v,ci.disc)||''),
        fleet:String(g_(v,ci.fleet)||''),
        contactName:String(g_(v,ci.cName)||''), contactEmail:String(g_(v,ci.cEmail)||''), contactPhone:String(g_(v,ci.cPhone)||''),
        terms:String(g_(v,ci.terms)||''), paidDate:(dd.paidDate||fmtDate_(g_(v,ci.paidDate))), sentDate:(dd.sentDate||fmtDate_(g_(v,ci.sentDate))),
        pdfUrl:String(g_(v,ci.invPdf)||g_(v,ci.poReqPdf)||''), poReqPdf:String(g_(v,ci.poReqPdf)||''), invPdf:String(g_(v,ci.invPdf)||''),
        poPdf:String(g_(v,ci.poPdf)||''), sgnPdf:String(g_(v,ci.sgnPdf)||''), inboxFlag:String(g_(v,ci.inbox)||''), draft:x_(g_(v,ci.draft)),
        lineItems:pk.lines, notes:(pk.notes || String(g_(v,ci.notes)||'')),
        lastContact:String(g_(v,ci.lastContact)||''),
        invThread:String(g_(v,ci.invThread)||''), remindersSent:countVal_(g_(v,ci.remindersSent)),
        lastReminder:(dd.lastReminder||(ci.lastReminder>=0?isoDay_(g_(v,ci.lastReminder)):'')), reminderDraft:(dd.reminderDraft||(ci.reminderDraft>=0?isoDay_(g_(v,ci.reminderDraft)):'')),
        voidNote:(isVoid_(status)?String(g_(v,ci.notes)||'').split('\n')[0]:''),                // Show voided: the dated "VOID … — reason" line from the Notes column
        stage:String(g_(v,ci.stage)||''), stageSince:(dd.stageSince||(ci.stageSince>=0?isoDay_(g_(v,ci.stageSince)):'')),   // display value: raw Date reads back a day early
        _tab:name, _row:rowNum };
}
/* Read ONE tracker row and return its summary record (used after a save — #8). */
function rowRecord_(tab,rowN){
  try{ rowN=Number(rowN); if(!rowN) return null;
    var sh=SpreadsheetApp.openById(BOOK_ID).getSheetByName(tab||WRITE_TAB); if(!sh) return null;
    var lc=sh.getLastColumn(), top=sh.getRange(1,1,Math.min(sh.getLastRow(),15),lc).getValues();
    var hr=trackerHeaderRow_(top); if(hr<0) return null;
    var ci=mapCols_(hdr_(top[hr]));
    var dd={}; ['date','paidDate','sentDate'].forEach(function(k){ if(ci[k]>=0) dd[k]=dispToIso_(sh.getRange(rowN,ci[k]+1).getDisplayValue()); });
    return summaryRow_(sh.getRange(rowN,1,1,lc).getValues()[0],ci,tab||WRITE_TAB,rowN,dd);
  }catch(e){ return null; }
}
/* Dates come from what the cell DISPLAYS (e.g. "1/7/2026"), so the dashboard always shows exactly the date
   in the sheet — no time-zone conversion can shift it a day. Falls back to the raw value if the text isn't a date. */
function dateDisplayCols_(sh,ci,nRows){ var out={};
  ['date','paidDate','sentDate','stageSince','lastReminder','reminderDraft'].forEach(function(k){ if(ci[k]>=0) out[k]=sh.getRange(1,ci[k]+1,nRows,1).getDisplayValues(); }); return out; }
function dispRow_(dc,r){ var o={}; Object.keys(dc).forEach(function(k){ o[k]=dispToIso_(dc[k][r]&&dc[k][r][0]); }); return o; }
function dispToIso_(s){ s=String(s||'').trim(); var m;
  if((m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return m[1]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[3]).slice(-2);
  if((m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))){ var y=m[3].length===2?'20'+m[3]:m[3]; return y+'-'+('0'+m[1]).slice(-2)+'-'+('0'+m[2]).slice(-2); }
  return ''; }
function mapCols_(m){
  var ci={}; Object.keys(A).forEach(function(k){ ci[k]=col_(m,A[k]); });
  ci.poAssigned=col_(m,['po assigned']);
  return ci;
}
function unitText_(u,inv){ var s=String(u||''); if(/765/.test(s)) return '765'; if(/755/.test(s)) return '755';
  var iv=String(inv||'').trim(); if(iv.charAt(0)==='5'&&iv.charAt(1)==='1') return '755'; if(iv.charAt(0)==='5'&&iv.charAt(1)==='0') return '765'; return '755'; }

/* ============================ INSPECT (verification) ============================ */
/* Read-only: size + formula weight of every tab, so we can see what the workbook recalculates on each save. */
function sheetStats_(){
  var ss=SpreadsheetApp.openById(BOOK_ID), out=[], VOL=/\b(NOW|TODAY|RAND|RANDBETWEEN|INDIRECT|OFFSET|IMPORTRANGE|IMPORTXML|IMPORTDATA|GOOGLEFINANCE)\s*\(/i;
  ss.getSheets().forEach(function(sh){
    var t=Date.now(), lr=sh.getLastRow(), lc=sh.getLastColumn(), f=0, refs=0, vol=0, arr=0, whole=0;
    if(lr>0&&lc>0){ sh.getRange(1,1,lr,lc).getFormulas().forEach(function(row){ row.forEach(function(x){ if(!x) return; f++;
      if(/Billing Tracker/i.test(x)) refs++; if(VOL.test(x)) vol++; if(/ARRAYFORMULA|QUERY\s*\(|FILTER\s*\(/i.test(x)) arr++;
      if(/![A-Z]{1,3}:[A-Z]{1,3}\b|\b[A-Z]{1,3}:[A-Z]{1,3}\b/.test(x)) whole++; }); }); }
    out.push({tab:sh.getName(), hidden:sh.isSheetHidden(), maxRows:sh.getMaxRows(), maxCols:sh.getMaxColumns(), lastRow:lr, lastCol:lc,
      formulas:f, refsTracker:refs, volatile:vol, arrayOrQuery:arr, wholeColumnRefs:whole, readMs:Date.now()-t});
  });
  return {tabs:out};
}
function inspect_(){
  var ss=SpreadsheetApp.openById(BOOK_ID), out={book:ss.getName(), tabs:[]};
  TRK_TABS.forEach(function(name){
    var sh=ss.getSheetByName(name); if(!sh){ out.tabs.push({tab:name, error:'missing'}); return; }
    var lastR=Math.min(sh.getLastRow(),8), lastC=sh.getLastColumn();
    if(lastR<1){ out.tabs.push({tab:name, error:'empty'}); return; }
    var vals=sh.getRange(1,1,lastR,lastC).getValues();
    var hr=trackerHeaderRow_(vals); var m= hr>=0?hdr_(vals[hr]):{};
    var headers=[]; (hr>=0?vals[hr]:(vals[0]||[])).forEach(function(x,i){ if(String(x).trim()!=='') headers.push(colLetter_(i)+'='+String(x).trim()); });
    var ci=mapCols_(m), detected={}; Object.keys(ci).forEach(function(k){ if(ci[k]>=0) detected[k]=colLetter_(ci[k])+' ('+String(vals[hr][ci[k]]).trim()+')'; });
    var samples=[]; for(var r=hr+1;r<Math.min(vals.length,hr+4);r++){ samples.push(vals[r].slice(0,Math.min(lastC,26))); }
    out.tabs.push({tab:name, headerRow:(hr+1), headers:headers, detected:detected, sampleRows:samples});
  });
  return out;
}
function colLetter_(i){ var s=''; i=Number(i); do{ s=String.fromCharCode(65+(i%26))+s; i=Math.floor(i/26)-1; }while(i>=0); return s; }

/* ============================ SCHEDULE + DIRECTORY ============================ */
function getSchedule_(){ return { '755':readSch_(SCH_755), '765':readSch_(SCH_765) }; }
function readSch_(name){
  var sh=SpreadsheetApp.openById(BOOK_ID).getSheetByName(name); if(!sh||sh.getLastRow()<2) return [];
  var vals=sh.getRange(1,1,sh.getLastRow(),sh.getLastColumn()).getValues(), m=hdr_(vals[0]);
  var iCat=col_(m,['schedule category','category']), iItem=col_(m,['schedule item','item']),
      iUom=col_(m,['unit of measure','unit','uom']), iRate=col_(m,['standard rate','rate']), iAct=col_(m,['active']);
  var out=[]; for(var r=1;r<vals.length;r++){ var v=vals[r], item=g_(v,iItem); if(!item) continue;
    if(iAct>=0 && String(v[iAct]).toLowerCase()==='no') continue;
    out.push([String(g_(v,iCat)||''),String(item),String(g_(v,iUom)||'EA'),(v[iRate]===''||v[iRate]==null)?null:Number(v[iRate])]); }
  return out;
}
function getDirectory_(){
  var sh=SpreadsheetApp.openById(BOOK_ID).getSheetByName(DIRECTORY); if(!sh||sh.getLastRow()<2) return {fleets:[]};
  var vals=sh.getRange(1,1,sh.getLastRow(),sh.getLastColumn()).getValues(), m=hdr_(vals[0]);
  var iF=col_(m,['fleet #','fleet']), iN=col_(m,['supervisor','contact','name']), iE=col_(m,['supervisor email','email']),
      iP=col_(m,['supervisor phone','phone']), iO=col_(m,['current operator','operator']);
  var out=[], extra=[]; for(var r=1;r<vals.length;r++){ var v=vals[r], n=g_(v,iN); if(!n) continue;
    var rec={fleet:String(g_(v,iF)||'').trim(),name:String(n),email:String(g_(v,iE)||''),phone:String(g_(v,iP)||''),operator:String(g_(v,iO)||'')};
    if(rec.fleet) out.push(rec); else extra.push({name:rec.name,email:rec.email,phone:rec.phone}); }   // blank Fleet # = extra contact
  return {fleets:out, extra:extra};
}

/* Dropdown source lists from the "Lists" tab: A=Operators, B=Category (Disc). The first cell holds "Label FirstValue". */
function getLists_(){
  var sh=SpreadsheetApp.openById(BOOK_ID).getSheetByName(LISTS_TAB);
  if(!sh||sh.getLastRow()<1) return {operators:[], disc:[]};
  return { operators: listCol_(sh,1,'Operators'), disc: listCol_(sh,2,'Category') };
}
function listCol_(sh,colIdx,label){
  var last=sh.getLastRow(); if(last<1||colIdx>sh.getLastColumn()) return [];
  var vals=sh.getRange(1,colIdx,last,1).getValues().map(function(r){return String(r[0]||'').trim();});
  var out=[];
  vals.forEach(function(v,i){
    if(!v) return;
    if(i===0 && label){ v=v.replace(new RegExp('^'+label+'\\b\\s*','i'),'').trim(); }  // strip the column-header label ("Operators" / "Operators (All)")
    if(!v || /^\(all\)$/i.test(v)) return;                                             // drop the header / "(All)" filter option
    if(out.indexOf(v)<0) out.push(v);
  });
  return out;
}
/* ============================ EMAIL LISTS (CC recipients per document type) ============================ */
/* One "Email Lists" tab drives who is CC'd on each document: A=PO Request, B=Invoice, C=Reminder, D=Collections.
   The tab is created + seeded with the current defaults the first time it is read (or Run ▸ seedEmailLists). */
function emailListsSheet_(){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(EMAIL_TAB);
  if(!sh) sh=ss.insertSheet(EMAIL_TAB);
  EMAIL_COLS.forEach(function(c,idx){
    var col=idx+1, last=Math.max(sh.getLastRow(),1);
    var vals=sh.getRange(1,col,last,1).getValues().map(function(r){return String(r[0]||'').trim();});
    if(!vals.some(function(v){return v.indexOf('@')>0;})){                               // column has no emails yet → seed defaults
      var rows=[[c.label]].concat(c.def.map(function(e){return [e];}));
      sh.getRange(1,col,rows.length,1).setValues(rows);
    }
  });
  try{ sh.setFrozenRows(1); sh.getRange(1,1,1,EMAIL_COLS.length).setFontWeight('bold'); sh.setColumnWidths(1,EMAIL_COLS.length,240); }catch(e){}
  return sh;
}
function readEmailCol_(sh,col,label){
  var last=sh.getLastRow(); if(last<1) return [];
  var vals=sh.getRange(1,col,last,1).getValues().map(function(r){return String(r[0]||'').trim();});
  var out=[];
  vals.forEach(function(v,i){
    if(!v) return;
    if(i===0){ v=v.replace(new RegExp('^'+label+'\\b\\s*','i'),'').trim(); }              // strip the header label
    if(v && v.indexOf('@')>0 && out.indexOf(v)<0) out.push(v);                            // keep only emails, dedup
  });
  return out;
}
function getEmails_(){
  var sh=emailListsSheet_(), out={};
  EMAIL_COLS.forEach(function(c,idx){ var l=readEmailCol_(sh,idx+1,c.label); out[c.key]=l.length?l:c.def.slice(); });
  return out;
}
/* Run this once from the editor to create + populate the Email Lists tab immediately (no redeploy needed). */
function seedEmailLists(){ emailListsSheet_(); return 'Email Lists tab is ready on the sheet — edit the PO Request / Invoice / Reminder / Collections columns there.'; }

/* ============================ GOOGLE DRIVE (save each PO Request / Invoice PDF) ============================ */
var MONTHS_=['January','February','March','April','May','June','July','August','September','October','November','December'];
function folderChild_(parent,name){ var it=parent.getFoldersByName(name); return it.hasNext()?it.next():parent.createFolder(name); }
function cleanName_(s){ return String(s==null?'':s).replace(/[\\\/:*?"<>|]/g,'-').replace(/\s+/g,' ').trim(); }
/* Naming scheme (Job ID, 2026-09-23) — every file for a job starts with that job's PO Request # (the Job ID),
   then the step, so one Drive search pulls the whole job in workflow order:
     <Job ID> - <Step> <Doc #> - <YYYY-MM-DD> - <Operator> - <Location> - <Work Type> - <Unit>.pdf
     EWS-POR-00022 - 1 PO Request - 2026-06-14 - Ascent - Charley Pad - Rig Up - 765.pdf
     EWS-POR-00022 - 2 PO EWSO-PO-2518 - 2026-06-15 - Ascent - Charley Pad - Rig Up - 765.pdf
     EWS-POR-00022 - 3 INV 50494 - 2026-06-16 - Ascent - Charley Pad - Rig Up - 765.pdf
     EWS-POR-00022 - 4 SIGNED INV 50494 - 2026-06-18 - Ascent - Charley Pad - Rig Up - 765.pdf
   Filing: EWS Billing / <765 · Operations | 755 · Equipment> / <1 · PO Requests | 2 · Customer POs | 3 · Invoices |
   4 · Signed Invoices>, plus EWS Billing / 0 · Inbox (drop zone, see processDriveInbox). The linker reads the
   NAME (parseScheme_), and still understands the old names ("Invoice 50494 - …", "SIGNED - Invoice …",
   "EWS-POR-… - …", "EWSO-PO-… - …"). Folders whose name starts with "_" are skipped. */
function unitCode_(u){ u=String(u||''); return /765/.test(u)?'765':(/755/.test(u)?'755':''); }
function unitFolder_(u){ var c=unitCode_(u); return c==='765'?'765 · Operations':(c==='755'?'755 · Equipment':''); }
function schemeTail_(p){
  var parts=[p.operator,p.location,p.disc,unitCode_(p.unit)].map(cleanName_).filter(Boolean);
  return parts.length?(' - '+parts.join(' - ')):'';
}
function isoDay_(d){                                                  // any date-ish → "YYYY-MM-DD" ('' if unusable)
  if(!d) return ''; if(d instanceof Date) return isNaN(d.getTime())?'':Utilities.formatDate(d,sheetTz_(),'yyyy-MM-dd');
  var s=String(d).trim(), iso=dispToIso_(s); if(iso) return iso;
  var t=new Date(s); return isNaN(t.getTime())?'':Utilities.formatDate(t,sheetTz_(),'yyyy-MM-dd');
}
function stepLabel_(p,action){
  return action==='invoice' ? '3 INV '+(cleanName_(p.inv)||'PENDING')
       : action==='signed'  ? '4 SIGNED INV '+(cleanName_(p.inv)||'PENDING')
       : action==='custpo'  ? '2 PO '+(cleanName_(p.po)||'PENDING')
       :                      '1 PO Request';
}
function porDisplay_(v){ var m=String(v==null?'':v).match(/EWSO?\s*-?\s*POR\s*-?\s*(?:([A-Z]{2})\s*-?\s*)?(\d+)/i);   // tidy Job ID: EWS-POR-000025 → EWS-POR-00025
  if(!m) return cleanName_(v); var d=String(Number(m[2])); while(d.length<5) d='0'+d; return 'EWS-POR-'+(m[1]?m[1].toUpperCase()+'-':'')+d; }
function schemeKey_(p,action){ var job=porDisplay_(p.poReq||''); return (job?job+' - ':'')+stepLabel_(p,action)+' - '; }  // name up to the date
function pdfFileName_(p,action){
  return cleanName_(schemeKey_(p,action)+(isoDay_(p.date)||isoDay_(new Date()))+schemeTail_(p))+'.pdf';
}
/* Parse a new-scheme name → {step:1-4, action, job, ref, date}; null for old-style names. */
function parseScheme_(name){
  var parts=String(name||'').replace(/\.pdf$/i,'').split(' - ');
  for(var i=0;i<Math.min(parts.length,2);i++){
    var m=parts[i].trim().match(/^([1-4])\s+(PO Request|SIGNED INV|INV|PO)\b\s*(.*)$/i);
    if(m){ var st=Number(m[1]), d=String(parts[i+1]||'').trim();
      return { step:st, action:['','po','custpo','invoice','signed'][st], job:i?parts[0].trim():'',
               ref:m[3].trim().replace(/^PENDING$/i,''), date:/^\d{4}-\d{2}-\d{2}$/.test(d)?d:'' }; }
  }
  return null;
}
/* Structure (no year level, 2026-09-23): EWS Billing / <765 · Operations | 755 · Equipment> / <stage>, where
   stage is the document's step in the flow. Files whose unit is unknown land in the EWS Billing root. */
function stageFolder_(action){
  return action==='invoice' ? '3 · Invoices'
       : action==='signed'  ? '4 · Signed Invoices'
       : action==='custpo'  ? '2 · Customer POs'
       :                       '1 · PO Requests';   // 'po' = PO request
}
function billingFolder_(root,p,action){
  var uf=unitFolder_(p.unit); if(!uf) return root;                       // unit unknown → EWS Billing root
  return folderChild_(folderChild_(root,uf),stageFolder_(action));       // EWS Billing / <unit> / <stage>
}
function savePdf_(p,action){
  if(!p.pdfB64) return '';
  try{
    var folder=billingFolder_(DriveApp.getFolderById(DRIVE_ROOT),p,action);
    var fname=pdfFileName_(p,action);
    trashSameDoc_(folder,p,action,fname);                                  // keep one current version (any date)
    var file=folder.createFile(Utilities.newBlob(Utilities.base64Decode(p.pdfB64),'application/pdf',fname));
    return file.getUrl();
  }catch(e){ return 'ERR:'+e; }
}

/* Trash earlier copies of the SAME document in the folder: same "<Job ID> - <Step> <Doc #> - " prefix (the date
   and tail may differ), or the exact same name. */
/* 2026-10-16: compares every name in the stage folder with the POR # padding normalised. The old version searched
   Drive for the tracker's 6-digit "EWS-POR-000035", which never matches the 5-digit file names ("EWS-POR-00035 - …"),
   so each re-save left the earlier copy behind (POR-32 had 5 PO Request copies). */
function porPad_(s){ return String(s||'').replace(/(EWSO?\s*-?\s*POR\s*-?\s*(?:[A-Z]{2}\s*-?\s*)?)0*(\d+)/i,'$1$2').toUpperCase(); }
function trashSameDoc_(folder,p,action,fname){
  var raw=schemeKey_(p,action), key=porPad_(raw), fn=porPad_(fname), it=folder.getFiles();
  var byPrefix=!!String(p.poReq||'').trim() || (action!=='po' && !/PENDING - $/.test(raw));   // no Job ID and no doc # → exact name only (never "1 PO Request - …" for everything)
  while(it.hasNext()){ var f=it.next(); if(f.isTrashed()) continue;
    var n=porPad_(f.getName()); if(n===fn || (byPrefix && n.indexOf(key)===0)) f.setTrashed(true); }
}

/* ============================ APPEND / UPDATE (Billing Tracker tab) ============================ */
function appendDoc_(p,action){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(WRITE_TAB); if(!sh) return 0;
  var hr=trackerHeaderRow_(sh.getRange(1,1,Math.min(sh.getLastRow(),15),sh.getLastColumn()).getValues());
  if(hr<0) hr=0;
  var m=ensureLineItemsCol_(sh,hr);
  var amount=p.total!=null?Number(p.total):(p.lines||[]).reduce(function(a,l){return a+(Number(l.total)||0);},0);
  var linesJson=JSON.stringify({start:p.start||'', end:p.end||'', notes:p.notes||'', lines:(p.rawLines||p.lines||[])});  // pack: header dates/notes + line items
  var pdfUrl=savePdf_(p,action), pdfOk=(pdfUrl && pdfUrl.indexOf('ERR:')!==0)?pdfUrl:'';

  if(action==='invoice' && p.poReq){
    var found=poReqRowFree_(findRowByPoReq_(ss,p.poReq), p.inv);
    if(found){ var fm=ensureLineItemsCol_(found.sh,found.hr);
      new RowPatch_(found.sh,found.row,fm).set(A.inv,p.inv).set(A.amount,amount).set(A.po,p.po).set(A.lines,linesJson)
        .set(A.notes,p.notes).set(A.fleet,p.fleet).set(A.cEmail,p.contactEmail).set(A.invPdf,pdfOk).set(A.status,'Invoiced').flush();
      return {row:found.row, tab:found.sh.getName()};
    }
  }
  // Find the FIRST blank data row (key columns empty) so new entries slot in with the data —
  // NOT below the pre-filled formula columns (which can push appendRow thousands of rows down).
  var lastR=sh.getLastRow();
  var iInv=col_(m,A.inv), iPo=col_(m,A.poReq), iAmt=col_(m,A.amount), iDate=col_(m,A.date);
  var keyCols=[iInv,iPo,iAmt,iDate].filter(function(c){return c>=0;});
  var target=-1;
  if(lastR>hr+1 && keyCols.length){
    var maxKey=Math.max.apply(null,keyCols)+1;
    var scan=sh.getRange(hr+2,1,lastR-(hr+1),maxKey).getValues();
    for(var r=0;r<scan.length;r++){ var blank=true;
      for(var k=0;k<keyCols.length;k++){ if(String(scan[r][keyCols[k]]||'').trim()!==''){ blank=false; break; } }
      if(blank){ target=hr+2+r; break; } }
  }
  if(target<0) target=lastR+1;
  if(target > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), target - sh.getMaxRows());
  // Self-heal: if this row lacks the computed-column formulas, copy them (ref-adjusted) from the row above — so tidying can be aggressive without losing auto-calc.
  try{ if(target-1>=hr+2){ var lc2=sh.getLastColumn(),
      fa=sh.getRange(target-1,1,1,lc2).getFormulas()[0], fh=sh.getRange(target,1,1,lc2).getFormulas()[0];
      for(var c=0;c<fa.length;c++){ if(fa[c]&&fa[c].charAt(0)==='='&&!(fh[c]&&fh[c].charAt(0)==='='))
        sh.getRange(target-1,c+1).copyTo(sh.getRange(target,c+1),SpreadsheetApp.CopyPasteType.PASTE_FORMULA,false); } } }catch(e){}
  new RowPatch_(sh,target,m)
    .set(A.inv,p.inv).set(A.date, safeDate_(p.date)).set(A.amount,amount)
    .set(A.unit, p.unit==='765'?'765 · Operations':'755 · Equipment')   // Billing Unit label (still carries 765/755 so reads stay correct)
    .set(A.operator,p.operator).set(A.location,p.location).set(A.disc,p.disc).set(A.fleet,p.fleet)
    .set(A.poReq,p.poReq).set(A.po,p.po).set(A.lines,linesJson)
    .set(A.cName,p.contactName||p.contact).set(A.cEmail,p.contactEmail).set(A.cPhone,p.contactPhone)
    .set(action==='invoice'?A.invPdf:A.poReqPdf, pdfOk)
    .set(A.status, action==='invoice'?'Invoiced':'Requested')
    .set(A.notes, p.notes || [p.operator,p.location,p.disc].filter(Boolean).join(' - '))
    .flush();                                                            // one write for the whole row
  return {row:target, tab:sh.getName()};
}
function safeDate_(v){                                              // "2026-09-23" → that calendar day, midnight, no time component
  /* Returns the ISO day as a STRING on purpose. Handing Sheets a Date object hands it an instant,
     which the sheet then renders in ITS timezone - if that differs from the zone the Date was built
     in (script tz fallback, another script writing the row), the cell lands at e.g. 04:00 instead of
     midnight. Days Outstanding is TODAY()-A, so a 4-hour remainder showed up as 0.1666 days.
     An ISO string is parsed by the spreadsheet itself, in its own zone -> always exact midnight. */
  var m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(m) return m[0];
  var d = v ? new Date(v) : new Date(); if(isNaN(d.getTime()) || d.getFullYear()<2020 || d.getFullYear()>2100) d=new Date();
  return Utilities.formatDate(d, sheetTz_(), 'yyyy-MM-dd'); }

/* ONE-TIME REPAIR - Run ▸ normalizeInvoiceDatesPreview first (reports only), then normalizeInvoiceDates.
   Strips any time-of-day from Invoice Date on both tracker tabs, so TODAY()-A is a whole number of days
   again. Rewrites each affected cell as an ISO day string, which the sheet re-parses at midnight. */
function normalizeInvoiceDatesPreview(){ return normalizeDates_(true); }
function normalizeInvoiceDates(){ return normalizeDates_(false); }
function normalizeDates_(preview){
  var ss=SpreadsheetApp.openById(BOOK_ID), tz=sheetTz_(), out={preview:!!preview, tabs:[]};
  TRK_TABS.forEach(function(name){
    var sh=ss.getSheetByName(name); if(!sh) { out.tabs.push({tab:name, error:'missing'}); return; }
    var lastR=sh.getLastRow(), lastC=sh.getLastColumn(); if(lastR<2) return;
    var head=sh.getRange(1,1,Math.min(lastR,15),lastC).getValues();
    var hr=trackerHeaderRow_(head); if(hr<0){ out.tabs.push({tab:name, error:'no header row'}); return; }
    var ci=col_(hdr_(head[hr]), A.date); if(ci<0){ out.tabs.push({tab:name, error:'no Invoice Date column'}); return; }
    var first=hr+2, n=lastR-first+1; if(n<1) return;
    var rng=sh.getRange(first,ci+1,n,1), vals=rng.getValues(), fixed=0, samples=[];
    for(var i=0;i<n;i++){
      var d=vals[i][0]; if(!(d instanceof Date) || isNaN(d.getTime())) continue;
      var iso=Utilities.formatDate(d,tz,'yyyy-MM-dd');
      if(Utilities.formatDate(d,tz,'HH:mm:ss')==='00:00:00') continue;          // already clean
      if(samples.length<8) samples.push('row '+(first+i)+': '+Utilities.formatDate(d,tz,'yyyy-MM-dd HH:mm:ss')+' → '+iso);
      if(!preview) vals[i][0]=iso;                                              // string → sheet re-parses at midnight
      fixed++;
    }
    if(!preview && fixed) rng.setValues(vals);
    out.tabs.push({tab:name, rowsScanned:n, needFix:fixed, samples:samples});
  });
  Logger.log(JSON.stringify(out,null,2));
  return out;
}

/*************************************************************************************************
 * TIDY THE BILLING TRACKER — trims the thousands of empty formula-template rows.
 *   Run ▸ tidyPreview   first: reports what it WOULD do, changes nothing.
 *   Run ▸ tidyBillingTracker : keeps your data + a 50-row formula buffer, deletes the empty tail.
 *   SAFETY: never deletes at/above (last data row + buffer). Back up first (File ▸ Version history).
 *   New entries still auto-calculate — the append path self-heals the formulas past the buffer.
 *************************************************************************************************/
function tidyPreview(){ return tidyBillingTracker_(true); }
function tidyBillingTracker(){ return withJobLock_('tidyBillingTracker', function(){ return tidyBillingTracker_(false); }); }
function tidyBillingTracker_(preview){
  var sh=SpreadsheetApp.openById(BOOK_ID).getSheetByName(WRITE_TAB);
  var lastRow=sh.getLastRow(), lastC=sh.getLastColumn();
  var top=sh.getRange(1,1,Math.min(15,lastRow),lastC).getValues();
  var hr=trackerHeaderRow_(top); if(hr<0) hr=0;
  var m=hdr_(top[hr]);
  var iInv=col_(m,A.inv), iPo=col_(m,A.poReq), iAmt=col_(m,A.amount), iDate=col_(m,A.date);
  var keyCols=[iInv,iPo,iAmt,iDate].filter(function(c){return c>=0;});
  if(!keyCols.length) return 'Could not locate the key columns — nothing changed.';
  var maxKey=Math.max.apply(null,keyCols)+1;
  var vals=sh.getRange(1,1,lastRow,maxKey).getValues();
  var lastData=hr+1;
  for(var r=hr+1;r<vals.length;r++){ for(var k=0;k<keyCols.length;k++){ if(String(vals[r][keyCols[k]]||'').trim()!==''){ lastData=r+1; break; } } }
  var BUFFER=50, keepTo=lastData+BUFFER, maxRows=sh.getMaxRows(), toDelete=Math.max(0, maxRows-keepTo);
  var msg='Billing Tracker — last data row '+lastData+', sheet has '+maxRows+' rows. '
    +(preview?'WOULD keep':'Kept')+' through row '+keepTo+' ('+BUFFER+' template rows) and '
    +(preview?'WOULD delete ':'deleted ')+toDelete+' empty row(s).';
  if(!preview && toDelete>0) sh.deleteRows(keepTo+1, toDelete);
  return msg;
}

function updateRow_(p){
  if(p.field==='draft') return setDraft_(p);
  if(p.field==='contact') return setContact_(p);
  if(!p.inv && !p.poReq) return false;
  var ss=SpreadsheetApp.openById(BOOK_ID);
  var isPaid=p.field==='paid';
  var target = p.field==='signed'?A.signed : p.field==='poAssigned'?['po assigned'] : isPaid?A.paid : A.reminder;
  var mark=(String(p.value).toLowerCase().charAt(0)==='y')?'Yes':'No';
  var f=(p.inv && findRowBy_(ss,A.inv,p.inv)) || (p.poReq && findRowBy_(ss,A.poReq,p.poReq)); if(!f) return false;   // rows still at "PO requested" have no Invoice # yet
  var iCol=col_(f.m,target);
  if(iCol>=0) f.sh.getRange(f.row,iCol+1).setValue(mark==='Yes'?((isPaid||p.field==='signed')?'Yes':'X'):'');   // Signed and Paid write "Yes"; x_() still reads old X cells as Yes
  if(isPaid && mark==='Yes'){ var iPd=col_(f.m,A.paidDate);                  // Date Paid = the day it was marked paid (only if blank) — feeds Paid-this-month + turnaround
    if(iPd>=0){ var pdc=f.sh.getRange(f.row,iPd+1); if(!String(pdc.getDisplayValue()||'').trim()) pdc.setValue(isoDay_(new Date())); } }
  if(p.field==='poAssigned' && mark==='Yes' && p.po){ var iPo2=col_(f.m,A.po);  // PO # typed in the "Customer PO received" box → PO # column if still blank
    if(iPo2>=0){ var pc2=f.sh.getRange(f.row,iPo2+1); if(!String(pc2.getValue()||'').trim()) pc2.setValue(String(p.po).trim().toUpperCase().replace(/^[=+\-@]+/,'').slice(0,40)); } }
  if(isPaid){ var iSt=col_(f.m,A.status);
    if(iSt>=0){ var stc=f.sh.getRange(f.row,iSt+1), cur=String(stc.getValue()||'').trim();
      if(mark==='Yes') stc.setValue('Paid');
      else if(/^paid$/i.test(cur)) stc.setValue(''); } }
  if(mark==='Yes' && (p.field==='signed'||p.field==='poAssigned')){             // confirming a Gmail/Inbox-filed PDF clears its flag
    var iFl=col_(f.m,A.inbox);
    if(iFl>=0){ var fc=f.sh.getRange(f.row,iFl+1), flag=String(fc.getValue()||'');
      if(p.field==='poAssigned' && /^Customer PO/i.test(flag)){
        var pm=flag.match(/EWSO?-PO-\d+/i), iPo=col_(f.m,A.po);                  // PO # read off the PDF → PO # column if still blank
        if(pm && iPo>=0){ var pc=f.sh.getRange(f.row,iPo+1); if(!String(pc.getValue()||'').trim()) pc.setValue(pm[0].toUpperCase()); }
        fc.setValue(''); }
      if(p.field==='signed' && /^Signed/i.test(flag)) fc.setValue('');
    } }
  return true;
}

/* ☆ Draft flag (dashboard star). Finds the row by Invoice #, else PO Request #; adds a "Draft" column
   at the end of the header row the first time it's used. Value "Yes" or blank. */
function setDraft_(p){
  var ss=SpreadsheetApp.openById(BOOK_ID), on=String(p.value).toLowerCase().charAt(0)==='y';
  var f=(p.inv && findRowBy_(ss,A.inv,p.inv)) || (p.poReq && findRowBy_(ss,A.poReq,p.poReq)); if(!f) return false;
  var c=col_(f.m,A.draft);
  if(c<0){ var h=hdrInfo_(f.sh); c=f.sh.getLastColumn(); f.sh.getRange(h.hr+1,c+1).setValue('Draft'); delete HDR_MEMO_[f.sh.getName()]; }
  f.sh.getRange(f.row,c+1).setValue(on?'Yes':'');
  return true;
}

/* ✎ Note on a Pipeline card (2026-12-04): "Last Contact" column = "YYYY-MM-DD · note" (added at the end of the header the
   first time), and every note is appended to the "Contact Log" tab with who wrote it, so nothing is lost when it's replaced. */
var CONTACT_LOG_TAB='Contact Log';
function setContact_(p){
  var ss=SpreadsheetApp.openById(BOOK_ID), f=(p.inv && findRowBy_(ss,A.inv,p.inv)) || (p.poReq && findRowBy_(ss,A.poReq,p.poReq)); if(!f) return false;
  var note=String(p.value||'').replace(/\s+/g,' ').trim().replace(/^[=+\-@]+/,'').slice(0,200); if(!note) return false;
  var c=col_(f.m,A.lastContact);
  if(c<0){ c=f.sh.getLastColumn(); f.sh.getRange(f.hr+1,c+1).setValue('Last Contact'); delete HDR_MEMO_[f.sh.getName()]; }
  f.sh.getRange(f.row,c+1).setValue(isoDay_(new Date())+' · '+note);
  try{ var lg=ss.getSheetByName(CONTACT_LOG_TAB);
    if(!lg){ lg=ss.insertSheet(CONTACT_LOG_TAB); lg.appendRow(['Timestamp','Invoice # / PO Request #','Job','Note','By']); lg.setFrozenRows(1); }
    var v=f.sh.getRange(f.row,1,1,f.sh.getLastColumn()).getValues()[0];
    var job=[g_(v,col_(f.m,A.operator)),g_(v,col_(f.m,A.location))].map(String).filter(function(t){ return t.trim(); }).join(' - ');
    lg.appendRow([Utilities.formatDate(new Date(),sheetTz_(),'yyyy-MM-dd HH:mm'), String(p.inv||p.poReq||''), job, note, String(p.by||'')]); }catch(e){}
  return true;
}

/* Delete a single erroneous entry — only from the current Billing Tracker tab (history is never touched). */
function deleteDoc_(p){
  /* M3 (2026-12-04): never deleteRow. The row stays on the sheet with Invoice Status = "Void" and a dated note, so
     rows never shift under the hourly/daily jobs and a voided PO Request / Invoice # is never handed out again.
     Void rows drop out of the site, the autopilot, the Gmail auto-file and the duplicate checks. */
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(WRITE_TAB); if(!sh) return false;
  var h=hdrInfo_(sh); if(!h) return false;
  var inv=String(p.inv||'').trim().toLowerCase(), poReq=String(p.poReq||'').trim().toLowerCase();
  if(!inv && !poReq) return false;
  var iInv=col_(h.m,A.inv), iPo=col_(h.m,A.poReq), iSt=col_(h.m,A.status), iNo=col_(h.m,A.notes);
  if(iSt<0) return false;
  var invs=keyCol_(sh,h.hr,iInv), pos=keyCol_(sh,h.hr,iPo), sts=keyCol_(sh,h.hr,iSt), n=Math.max(invs.length,pos.length);
  for(var r=0;r<n;r++){
    if(isVoid_(sts[r])) continue;
    var rInv=invs[r]||'', rPo=pos[r]||'';
    var ok=(inv? rInv===inv : true) && (poReq? rPo===poReq : true) && ((inv&&rInv===inv)||(poReq&&rPo===poReq));
    if(ok){ var rowN=h.hr+2+r;
      sh.getRange(rowN,iSt+1).setValue('Void');
      if(iNo>=0){ var c=sh.getRange(rowN,iNo+1), cur=String(c.getValue()||'');
        c.setValue('VOID '+isoDay_(new Date())+(p.by?' by '+p.by:'')+(p.reason?' — '+String(p.reason).slice(0,200):'')+(cur?'\n'+cur:'')); }
      return rowN; }
  }
  return false;
}
function isVoid_(status){ return /^\s*void/i.test(String(status==null?'':status)); }

/* ============================ C1: INVOICE NUMBERS (2026-12-04) ============================
   The server, not the browser, decides the next Invoice #: highest on either tracker tab (Void rows included)
   or the high-water mark INV_HIGH_<series>, + 1. Series: 51 = 755 Equipment, 50 = 765 Operations (6-digit
   numbers are deliberate and simply continue). invGuard_ refuses an Invoice # that already belongs to a
   different job, so a stale page or a second tab can never put one number on two jobs again (#51078). */
function invSeries_(unit,inv){ var s=String(inv||'').trim(); if(/^5[01]\d{3,}$/.test(s)) return s.slice(0,2); return unitCode_(unit)==='765'?'50':'51'; }
function invRowsOnSheet_(){
  var ss=SpreadsheetApp.openById(BOOK_ID), out=[];
  TRK_TABS.forEach(function(name){ var sh=ss.getSheetByName(name); if(!sh) return; var h=hdrInfo_(sh); if(!h) return;
    var n=sh.getLastRow()-(h.hr+1); if(n<1) return; var vals=sh.getRange(h.hr+2,1,n,sh.getLastColumn()).getValues();
    var c={inv:col_(h.m,A.inv),por:col_(h.m,A.poReq),op:col_(h.m,A.operator),loc:col_(h.m,A.location),st:col_(h.m,A.status)};
    vals.forEach(function(v,i){ var inv=c.inv>=0?String(v[c.inv]==null?'':v[c.inv]).trim():''; if(!inv) return;
      out.push({inv:inv, tab:name, row:h.hr+2+i, poReq:c.por>=0?String(v[c.por]||'').trim():'', operator:c.op>=0?String(v[c.op]||'').trim():'',
                location:c.loc>=0?String(v[c.loc]||'').trim():'', void:isVoid_(c.st>=0?v[c.st]:'')}); }); });
  return out;
}
function nextInvNums_(rows){
  rows=rows||invRowsOnSheet_(); var pr=PropertiesService.getScriptProperties(), out={};
  ['51','50'].forEach(function(ser){ var m=Number(pr.getProperty('INV_HIGH_'+ser)||0);
    rows.forEach(function(r){ if(/^\d{5,7}$/.test(r.inv) && r.inv.indexOf(ser)===0) m=Math.max(m,Number(r.inv)); });
    out[ser]=String(m+1); });
  return out;
}
function bumpInvHigh_(inv){ var s=String(inv||'').trim(); if(!/^5[01]\d{3,5}$/.test(s)) return; var k='INV_HIGH_'+s.slice(0,2), pr=PropertiesService.getScriptProperties();
  if(Number(s)>Number(pr.getProperty(k)||0)) pr.setProperty(k,s); }
function sameJob_(r,p){
  var a=porNorm_(r.poReq), b=porNorm_(p.poReq);
  if(a&&b) return a===b;
  var lc=function(x){ return String(x||'').trim().toLowerCase(); }, near=function(x,y){ x=lc(x); y=lc(y); return !!x&&!!y&&(x===y||x.indexOf(y)>=0||y.indexOf(x)>=0); };
  return near(r.operator,p.operator) && near(r.location,p.location);
}
/* → null if p.inv is free or already this job's; otherwise {inv,row,tab,operator,location,poReq,next,msg}. */
function invGuard_(p){
  var inv=String(p.inv||'').trim(); if(!inv) return null;
  var rows=invRowsOnSheet_(), hits=rows.filter(function(r){ return r.inv.toLowerCase()===inv.toLowerCase(); });
  if(!hits.length) return null;
  if(hits.some(function(r){ return !r.void && sameJob_(r,p); })) return null;           // re-generating / saving this job's own invoice
  var h=hits[0], next=nextInvNums_(rows)[invSeries_(p.unit,inv)];
  return {inv:inv, row:h.row, tab:h.tab, operator:h.operator, location:h.location, poReq:h.poReq, void:h.void, next:next,
    msg:'Invoice #'+inv+' is already '+(h.void?'used by a voided entry':'used')+' ('+[h.operator,h.location].filter(Boolean).join(' - ')+(h.poReq?', '+h.poReq:'')+', '+h.tab+' row '+h.row+'). The next free number is '+next+'.'};
}
/* saveDoc_: find this job's row for an Invoice # (prefers the row whose PO Request # matches; skips Void rows). */
function findInvRowForJob_(ss,p){
  var inv=String(p.inv||'').trim(); if(!inv) return null;
  var hits=invRowsOnSheet_().filter(function(r){ return !r.void && r.inv.toLowerCase()===inv.toLowerCase(); }); if(!hits.length) return null;
  var h=hits.filter(function(r){ return sameJob_(r,p); })[0]||hits[0], sh=ss.getSheetByName(h.tab), hi=hdrInfo_(sh);
  return {sh:sh,row:h.row,hr:hi.hr,m:hi.m};
}

/* ============================ HELPERS ============================ */
function trackerHeaderRow_(vals){
  for(var i=0;i<Math.min(vals.length,15);i++){ var row=vals[i].map(function(x){return String(x).trim().toLowerCase();});
    if(row.indexOf('invoice #')>=0||row.indexOf('invoice')>=0||row.indexOf('invoice date')>=0||(row.indexOf('billing unit')>=0&&row.indexOf('signed')>=0)) return i; }
  return -1;
}
function hdr_(h){ var m={}; h.forEach(function(x,i){ var k=String(x).trim().toLowerCase(); if(k!=='' && !(k in m)) m[k]=i; }); return m; }
function col_(m,names){ for(var i=0;i<names.length;i++){ var k=String(names[i]).toLowerCase(); if(k in m) return m[k]; } return -1; }
function g_(v,i){ return i>=0?v[i]:''; }
function ensureLineItemsCol_(sh,hr){
  var m=hdr_(sh.getRange(hr+1,1,1,sh.getLastColumn()).getValues()[0]);
  if(col_(m,A.lines)<0){ var i=sh.getLastColumn(); sh.getRange(hr+1,i+1).setValue('Line Items'); m['line items']=i; }
  return m;
}
/* ============================ FAST ROW LOOKUPS (perf #7, 2026-09-23) ============================
   Instead of reading every column of every row, read the header block once per execution (memoized)
   and then only the ONE key column being searched. Current tab first, history tab second. */
var HDR_MEMO_={};
function hdrInfo_(sh){
  var k=sh.getName(); if(HDR_MEMO_[k]) return HDR_MEMO_[k];
  if(sh.getLastRow()<2) return null;
  var top=sh.getRange(1,1,Math.min(sh.getLastRow(),15),sh.getLastColumn()).getValues();
  var hr=trackerHeaderRow_(top); if(hr<0) return null;
  return (HDR_MEMO_[k]={hr:hr, m:hdr_(top[hr])});
}
function keyCol_(sh,hr,ci){                                   // values of one column, data rows only
  var n=sh.getLastRow()-(hr+1); if(n<1||ci<0) return [];
  return sh.getRange(hr+2,ci+1,n,1).getValues().map(function(r){return String(r[0]==null?'':r[0]).trim().toLowerCase();});
}
function findRowBy_(ss,names,val,tabs){
  var q=String(val==null?'':val).trim().toLowerCase(); if(!q) return null;
  var list=tabs||TRK_TABS;
  for(var t=0;t<list.length;t++){
    var sh=ss.getSheetByName(list[t]); if(!sh) continue;
    var h=hdrInfo_(sh); if(!h) continue;
    var ci=col_(h.m,names); if(ci<0) continue;
    var keys=keyCol_(sh,h.hr,ci), si=col_(h.m,A.status), sts=si>=0?keyCol_(sh,h.hr,si):[], idx=-1;
    while((idx=keys.indexOf(q,idx+1))>=0){ if(!isVoid_(sts[idx])) return {sh:sh,row:h.hr+2+idx,hr:h.hr,m:h.m}; }   // M3: never match a Void row
  }
  return null;
}
function findRowByPoReq_(ss,poReq){ return findRowBy_(ss,A.poReq,poReq); }
function findRowByInv_(ss,inv){ return findRowBy_(ss,A.inv,inv); }
/* A row found by PO Request # may be reused only if it has no Invoice # yet, or the SAME one.
   (One PO Request can carry several invoices — never overwrite a different invoice's row.) 2026-09-23 */
function poReqRowFree_(found,inv){
  if(!found) return null; inv=String(inv||'').trim(); if(!inv) return found;
  var m=found.m||hdrInfo_(found.sh).m;
  var i=col_(m,A.inv); if(i<0) return found;
  var cur=String(found.sh.getRange(found.row,i+1).getValue()||'').trim();
  return (!cur || cur.toLowerCase()===inv.toLowerCase()) ? found : null;
}
/* #6: batch a row's cell writes. Changed columns are grouped into contiguous runs and each run is written
   with ONE setValues call (typically 3–4 writes instead of ~15 single-cell writes). Columns that aren't being
   changed are never touched, so formula / computed columns are left exactly as they are. */
function RowPatch_(sh,row,m){ this.sh=sh; this.row=row; this.m=m; this.p={}; }
RowPatch_.prototype.set=function(names,val){ var i=col_(this.m,names); if(i>=0 && val!=='' && val!=null) this.p[i]=val; return this; };
RowPatch_.prototype.flush=function(){
  var ks=Object.keys(this.p).map(Number).sort(function(a,b){return a-b;}); if(!ks.length) return;
  var runs=[], cur=[ks[0]];
  for(var i=1;i<ks.length;i++){ if(ks[i]===ks[i-1]+1) cur.push(ks[i]); else { runs.push(cur); cur=[ks[i]]; } }
  runs.push(cur);
  var self=this;
  runs.forEach(function(r){ self.sh.getRange(self.row,r[0]+1,1,r.length).setValues([r.map(function(c){return self.p[c];})]); });
};
/* ---- Duplicate PO Request guard (2026.09.25-2) ----------------------------------------------------------
   Stops a second row for the same job: 2026-09-24 a stale builder re-Generated EWS-POR-000028/29 as 000036/37.
   Refuses a NEW PO Request row when (a) its PO Request # is already on the Billing Tracker, or (b) an open row
   (no Invoice #, not Paid) already has the same Billing Unit + Operator + Pad + Category + Amount.
   The page shows the match and can resend with force:true ("Create anyway"). Returns null when clear. */
function poGuard_(p,contentOnly){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(WRITE_TAB); if(!sh) return null;
  var h=hdrInfo_(sh); if(!h) return null; var m=h.m, n=sh.getLastRow()-(h.hr+1); if(n<1) return null;
  var vals=sh.getRange(h.hr+2,1,n,sh.getLastColumn()).getValues();
  var c={inv:col_(m,A.inv),por:col_(m,A.poReq),amt:col_(m,A.amount),unit:col_(m,A.unit),op:col_(m,A.operator),
         loc:col_(m,A.location),disc:col_(m,A.disc),st:col_(m,A.status),paid:col_(m,A.paid),date:col_(m,A.date)};
  var t=function(r,i){ return i>=0?String(r[i]==null?'':r[i]).trim():''; }, lc=function(v){ return String(v||'').trim().toLowerCase(); };
  var want=lc(p.poReq), unit=String(p.unit||''), amount=p.total!=null?Number(p.total):(p.lines||[]).reduce(function(a,l){return a+(Number(l.total)||0);},0);
  for(var r=0;r<vals.length;r++){ var v=vals[r], por=t(v,c.por); if(!por) continue;
    var info={poReq:por, row:h.hr+2+r, operator:t(v,c.op), location:t(v,c.loc), disc:t(v,c.disc), amount:Number(v[c.amt])||0,
              date:(v[c.date] instanceof Date)?Utilities.formatDate(v[c.date],ss.getSpreadsheetTimeZone()||'America/New_York','M/d/yyyy'):t(v,c.date)};
    if(!contentOnly && want && lc(por)===want){ info.kind='number'; info.msg=por+' is already on the Billing Tracker (row '+info.row+').'; return info; }
    if(t(v,c.inv) || /paid|void/i.test(t(v,c.st)) || /^y/i.test(t(v,c.paid))) continue;          // only open, not-yet-invoiced requests
    if(want && lc(por)===want) continue;
    if(unit && t(v,c.unit).indexOf(unit)<0) continue;
    if(lc(t(v,c.op))!==lc(p.operator) || lc(t(v,c.loc))!==lc(p.location) || lc(t(v,c.disc))!==lc(p.disc)) continue;
    if(Math.abs((Number(v[c.amt])||0)-amount)>0.005) continue;
    info.kind='content'; info.msg='Possible duplicate of '+por+' (row '+info.row+') — same unit, operator, pad, category and amount, still open.'; return info;
  }
  return null;
}
/* Orphan PO Request PDFs: a PO Request PDF filed in Drive whose EWS-POR number is on neither tracker tab —
   left behind when a request was re-generated under a new number or its row was deleted (9/23: POR 30/31
   = Porter North copies of 34; 33/36 = Pole Cat copies of 32/35). Read-only; cached until the next write. */
function orphanPdfs_(){
  var ss=SpreadsheetApp.openById(BOOK_ID), have={}, n=0;
  TRK_TABS.forEach(function(name){ var sh=ss.getSheetByName(name); if(!sh) return; var h=hdrInfo_(sh); if(!h) return;
    keyCol_(sh,h.hr,col_(h.m,A.poReq)).forEach(function(v){ var k=porNorm_(v); if(k){ have[k]=1; n++; } }); });
  if(!n) return {files:[], error:'no PO Request numbers read from the sheet'};          // never flag everything on a bad read
  var out=[];
  eachPdf_(DriveApp.getFolderById(DRIVE_ROOT),function(file){
    var name=file.getName(), ps=parseScheme_(name), por='';
    if(ps){ if(ps.step===1) por=ps.job; }                                      // "<Job ID> - 1 PO Request - …"
    else if(/^\s*EWSO?\s*-?\s*POR/i.test(name)) por=name;                        // older "EWS-POR-000030 - EQT - … .pdf" names
    if(!plainPor_(por)) return;                                                // OP-/ES- blanket requests are known history, never orphans
    var k=porNorm_(por); if(!k || have[k]) return;
    out.push({id:file.getId(), name:name, url:file.getUrl(), poReq:porDisplay_(por),
              created:Utilities.formatDate(file.getDateCreated(), ss.getSpreadsheetTimeZone()||'America/New_York', 'M/d/yyyy')});
  });
  out.forEach(function(f){ bumpPorHigh_(f.poReq); });                          // a number used by any filed PDF is never issued again
  return {files:out, porHigh:getPorHigh_()};
}
/* Move orphan PDFs (by id) to "_Trash - Review" in the EWS Billing folder. Only files that are STILL orphans move; nothing is deleted. */
function quarantinePdfs_(p){
  var ids=(p&&p.ids)||[], cur={}, moved=[]; if(!ids.length) return {moved:moved};
  orphanPdfs_().files.forEach(function(f){ cur[f.id]=f; });
  var root=DriveApp.getFolderById(DRIVE_ROOT), it=root.getFoldersByName('_Trash - Review'), tf=it.hasNext()?it.next():root.createFolder('_Trash - Review');
  ids.forEach(function(id){ if(!cur[id]) return; try{ DriveApp.getFileById(id).moveTo(tf); moved.push(cur[id].name); }catch(e){} });
  return {moved:moved};
}
/* PO Request # high-water mark: the highest number ever issued, kept even if its row is later deleted, so a
   number is never handed out twice (000036 was used on 9/23, its row vanished, and 36 was issued again 9/24). */
/* Plain series only: "EWS-POR-000036". The OP-/ES- series (EWS-POR-ES-9001) are separate older numbering and must not
   move the mark — 2026.09.25-3 let ES-9001 set it to 9001, so the mark now lives under a new key (POR_HIGH_V2). */
function plainPor_(s){ return /^\s*EWSO?\s*-?\s*POR\s*-?\s*\d+/i.test(String(s||'')); }
function getPorHigh_(){ return Number(PropertiesService.getScriptProperties().getProperty('POR_HIGH_V2')||0); }
function bumpPorHigh_(poReq){ if(!plainPor_(poReq)) return; var g=String(poReq).match(/(\d+)\s*$/); if(!g) return; var n=+g[1];
  try{ var pr=PropertiesService.getScriptProperties(); if(n>Number(pr.getProperty('POR_HIGH_V2')||0)) pr.setProperty('POR_HIGH_V2',String(n)); }catch(e){} }
/* Upsert a document by PO Request # (or Invoice #) — update the row in place if it exists, else write a new one. Never duplicates. */
function saveDoc_(p){
  var ss=SpreadsheetApp.openById(BOOK_ID);
  var amount=p.total!=null?Number(p.total):(p.lines||[]).reduce(function(a,l){return a+(Number(l.total)||0);},0);
  var linesJson=JSON.stringify({start:p.start||'', end:p.end||'', notes:p.notes||'', lines:(p.rawLines||p.lines||[])});
  var found = p.inv ? findInvRowForJob_(ss,p) : null;                                  // invoice # is the strongest key (this job's row, never a Void one)
  if(!found && p.poReq) found = poReqRowFree_(findRowByPoReq_(ss,p.poReq), p.inv);   // PO Request row only if not another invoice's
  if(found){
    var fm=ensureLineItemsCol_(found.sh,found.hr);
    new RowPatch_(found.sh,found.row,fm)
      .set(A.inv,p.inv).set(A.poReq,p.poReq).set(A.po,p.po).set(A.amount,amount)
      .set(A.operator,p.operator).set(A.location,p.location).set(A.disc,p.disc).set(A.fleet,p.fleet)
      .set(A.date,safeDate_(p.date)).set(A.lines,linesJson).set(A.notes,p.notes)
      .set(A.cName,p.contactName||p.contact).set(A.cEmail,p.contactEmail).set(A.cPhone,p.contactPhone)
      .set(A.status, p.inv?'Invoiced':'Requested')
      .flush();                                                          // one write instead of ~15
    if(p.pdfB64){                                                        // edits on Save: re-file the PDF (savePdf_ trashes the older copy of the same doc)
      var act=p.inv?'invoice':'po', url=savePdf_(p,act);
      if(url && url.indexOf('ERR:')!==0){ var lc=col_(fm,act==='invoice'?A.invPdf:A.poReqPdf); if(lc>=0) found.sh.getRange(found.row,lc+1).setValue(url); }
    }
    return {row:found.row, tab:found.sh.getName()};
  }
  if(!p.inv && !p.force){ var g=poGuard_(p,true); if(g) return {dup:g}; }         // a Save that would CREATE a PO Request row gets the same duplicate check
  return appendDoc_(p, p.inv?'invoice':'po');   // not on the sheet yet → create it (no duplicate)
}
/* ============================ ACCESS LOG (sign-in audit) ============================ */
function logLogin_(p){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(LOG_TAB);
  if(!sh){ sh=ss.insertSheet(LOG_TAB); sh.getRange(1,1,1,4).setValues([['Timestamp','Email','Name','Browser']]); sh.setFrozenRows(1);
    try{ sh.getRange(2,1,sh.getMaxRows()-1,1).setNumberFormat('@'); }catch(e){} }        // keep timestamps as literal text
  var tz=ss.getSpreadsheetTimeZone()||'America/New_York';
  var ts=Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');                     // server time = authoritative
  sh.appendRow([ts, String(p.email||''), String(p.name||''), String(p.browser||p.ua||'')]);
  return sh.getLastRow();
}
function getLogins_(e){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(LOG_TAB);
  if(!sh || sh.getLastRow()<2) return {logins:[]};
  var want=Math.min(sh.getLastRow()-1, 500);
  var vals=sh.getRange(sh.getLastRow()-want+1,1,want,4).getValues();
  var out=vals.map(function(r){ return {ts:String(r[0]), email:String(r[1]), name:String(r[2]), browser:String(r[3])}; });
  out.reverse();   // newest first
  return {logins:out};
}
/* Parse the Line Items cell — supports the old plain array AND the new {start,end,notes,lines} pack. */
function parsePack_(v){ var s=String(v||'').trim(); if(!s) return {lines:[]};
  try{ var o=JSON.parse(s);
    if(Array.isArray(o)) return {lines:o};
    if(o && typeof o==='object') return {lines:Array.isArray(o.lines)?o.lines:[], start:o.start||'', end:o.end||'', notes:o.notes||''};
  }catch(e){}
  return {lines:[]}; }
function x_(v){ var s=String(v||'').trim().toUpperCase(); return (s==='X'||s.charAt(0)==='Y'||s==='TRUE'||s==='1')?'Yes':'No'; }
function paid_(v){ var s=String(v||'').trim().toLowerCase(); if(!s) return 'No'; if(s==='no'||s==='n'||s==='false'||s==='0') return 'No'; return 'Yes'; }
/* Dates are formatted in the SPREADSHEET's time zone (not the script's) so the dashboard shows exactly the
   date that's in the cell — the two zones differ, which made every date read one day early (fixed 2026-09-23). */
var SHEET_TZ_=null;
function sheetTz_(){ if(!SHEET_TZ_){ try{ SHEET_TZ_=SpreadsheetApp.openById(BOOK_ID).getSpreadsheetTimeZone(); }catch(e){} SHEET_TZ_=SHEET_TZ_||Session.getScriptTimeZone(); } return SHEET_TZ_; }
function fmtDate_(d){ if(d instanceof Date) return Utilities.formatDate(d,sheetTz_(),'yyyy-MM-dd'); return d?String(d):''; }
function json_(o){ return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/*************************************************************************************************
 * BILLING AUTOPILOT  — runs on a daily time trigger, chases every open invoice automatically.
 *   • 7+ days unsigned  → signature reminder (SIGN & RETURN)
 *   • 20+ days unpaid    → collections reminder (PAST DUE)
 *   • Attaches the invoice PDF from Drive, throttled so nothing is nagged more than once a week
 *   • Emails Chad a daily AR digest (open count, $ outstanding, 60+ day escalations, aging PO Requests)
 *
 * SETUP (once): open this project → Run ▸ installAutopilot  (approve the Gmail/Drive prompt).
 *   Preview first without sending anything:  Run ▸ autopilotPreview  (writes nothing, returns counts).
 *   MODE starts as 'draft' — it creates Gmail drafts for you to review + send.  When you trust it,
 *   set AUTOPILOT.MODE = 'send' below and it will send automatically (from your @revolution-es.com).
 *   Turn it off any time:  Run ▸ removeAutopilot.
 *************************************************************************************************/
/* Targets per Pipeline column (Chad, 2026-12-04): [getting late, overdue] days. Keep in step with PIPE_SLA in index.html. */
var STAGE_SLA={porequested:[5,10], poassigned:[2,4], invoiced:[5,7], reminded:[4,7], signed:[30,45]};
/* Whole calendar days between two days in the sheet's time zone (11/4 → 12/4 = 30), same as the Pipeline cards.
   apDays_ rounds a partial day, so after noon it reads one higher — it stays as is for the autopilot's existing timing. */
function dayDiff_(from,to){ var a=isoDay_(from), b=isoDay_(to||new Date()); if(!a||!b) return null;
  var ua=Date.UTC(+a.slice(0,4),+a.slice(5,7)-1,+a.slice(8,10)), ub=Date.UTC(+b.slice(0,4),+b.slice(5,7)-1,+b.slice(8,10));
  return Math.max(0,Math.round((ub-ua)/864e5)); }
function stageDaysNow_(x,today){ return x.stageSince ? dayDiff_(x.stageSince,today||new Date()) : null; }
function overdueCards_(data,today){
  return data.map(function(x){ if(String(x.paid)==='Yes') return null; var st=stageOf_(x), t=STAGE_SLA[st], d=stageDaysNow_(x,today);
      return (t && d!=null && d>=t[1]) ? {x:x, st:st, d:d, late:t[1]} : null; })
    .filter(Boolean).sort(function(a,b){ return b.d-a.d; });
}

/* 📞 Call tasks (2026-12-04): once a card has sat in Reminded for STAGE_SLA.reminded[1]+ days, the daily autopilot run adds
   a Todoist task "Call <supervisor> — sign invoice #…" due today (once per invoice per stretch in Reminded).
   Turn it on: Project Settings ▸ Script Properties ▸ add TODOIST_TOKEN = your Todoist API token
   (Todoist ▸ Settings ▸ Integrations ▸ Developer). No token = nothing is created; Run ▸ callTasksPreview shows what would be. */
var TODOIST_TASKS_URL='https://api.todoist.com/api/v1/tasks';
function callTasksPreview(){ var r=callTasks_(getSummary_().rows,true); Logger.log(JSON.stringify(r,null,1)); return r; }
function callTasks_(data,preview){
  var today=new Date(), pr=PropertiesService.getScriptProperties(), token=String(pr.getProperty('TODOIST_TOKEN')||'').trim(), done={};
  try{ done=JSON.parse(pr.getProperty('CALL_TASKS')||'{}')||{}; }catch(e){ done={}; }
  var out={token:!!token, created:[], would:[], already:0, failed:[]};
  data.forEach(function(x){
    if(String(x.paid)==='Yes' || stageOf_(x)!=='reminded' || !x.stageSince || !x.inv) return;
    var d=dayDiff_(x.stageSince,today); if(d<STAGE_SLA.reminded[1]) return;
    var key=String(x.inv)+'@'+x.stageSince; if(done[key]){ out.already++; return; }
    var who=String(x.contactName||'').trim()||'the supervisor', ph=String(x.contactPhone||'').trim();
    var task={ content:'Call '+who+' — sign invoice #'+x.inv+' ('+x.operator+' - '+x.location+')',
      description:[ph?('Phone: '+ph):'No phone on file', x.contactEmail?('Email: '+x.contactEmail):'',
        'Fleet '+x.fleet+' · '+x.disc+' · $'+(Number(x.amount)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}),
        'In Reminded '+d+' days (since '+x.stageSince+'). Log the call with ✎ Note on the Pipeline card.'].filter(String).join('\n'),
      due_string:'today', priority:4 };
    if(preview || !token){ out.would.push(task.content+(ph?' · '+ph:'')); return; }
    try{ var r=UrlFetchApp.fetch(TODOIST_TASKS_URL,{method:'post', contentType:'application/json', headers:{Authorization:'Bearer '+token}, payload:JSON.stringify(task), muteHttpExceptions:true});
      if(r.getResponseCode()<300){ done[key]=isoDay_(today); out.created.push(task.content); } else out.failed.push(x.inv+' (Todoist HTTP '+r.getResponseCode()+')'); }
    catch(e){ out.failed.push(x.inv+' ('+e+')'); }
  });
  if(!preview && out.created.length){ var cut=today.getTime()-120*864e5;               // remember 120 days of created tasks
    Object.keys(done).forEach(function(k){ var t=new Date(String(done[k])+'T00:00:00').getTime(); if(!(t>=cut)) delete done[k]; });
    pr.setProperty('CALL_TASKS',JSON.stringify(done)); }
  return out;
}

/* 📈 Monthly turnaround report (2026-12-04): on the first autopilot run of each month, emails DIGEST_TO a summary of the
   month before, built from the Stage Log tab (every column move since 12/4/2026) plus Date Paid.
   Run ▸ turnaroundPreview to see this month-so-far in the log; Run ▸ turnaroundReport to email last month now. */
function turnaroundPreview(){ var r=turnaroundReport_(true,0); Logger.log(r.subject+'\n\n'+r.body); return r.subject+'\n\n'+r.body; }
function turnaroundReport(){ return withJobLock_('turnaroundReport', function(){ return turnaroundReport_(false,-1).subject; }); }
function turnaroundReport_(preview,monthOffset){
  var tz=sheetTz_(), now=new Date(), y=+Utilities.formatDate(now,tz,'yyyy'), m=+Utilities.formatDate(now,tz,'M')+(monthOffset||0);
  while(m<1){ m+=12; y--; } var ym=y+'-'+('0'+m).slice(-2), label=Utilities.formatDate(new Date(y,m-1,15),tz,'MMMM yyyy');
  var data=getSummary_().rows, byKey={}; data.forEach(function(x){ var k=String(x.inv||x.poReq||''); if(k) byKey[k]=x; if(x.poReq) byKey[String(x.poReq)]=byKey[String(x.poReq)]||x; });
  var all=stageLogRows_(), moves=all.filter(function(r){ return r.ts.slice(0,7)===ym; });
  var avg=function(a){ return a.length?Math.round(a.reduce(function(s,v){return s+v;},0)/a.length):0; }, money=function(n){ return '$'+Math.round(n||0).toLocaleString('en-US'); };
  var L=['TURNAROUND — '+label.toUpperCase(), ''];
  var paid=data.filter(function(x){ return String(x.paid)==='Yes' && (String(x.paidDate||'').slice(0,7)===ym); });
  moves.forEach(function(mv){ if(mv.to==='Paid'){ var x=byKey[mv.key]; if(x && paid.indexOf(x)<0) paid.push(x); } });
  L.push('Paid: '+paid.length+' invoice'+(paid.length===1?'':'s')+' · '+money(paid.reduce(function(s,x){ return s+(Number(x.amount)||0); },0)));
  L.push('Column moves logged: '+moves.length); L.push('');
  var per={}; moves.forEach(function(mv){ (per[mv.from]=per[mv.from]||[]).push(mv.days); });
  L.push('Average days in each column before moving on:');
  ['PO Requested','PO Assigned','Invoiced','Reminded','Signed'].forEach(function(c){ if(per[c]) L.push('   • '+c+': '+avg(per[c])+' days  ('+per[c].length+' job'+(per[c].length===1?'':'s')+')'); });
  if(!moves.length) L.push('   (no moves logged yet)');
  L.push('');
  var sig={}; moves.filter(function(mv){ return mv.to==='Signed'; }).forEach(function(mv){      // invoice sent → signed, summed over Invoiced + Reminded
    var tot=all.filter(function(r){ return r.key===mv.key && (r.from==='Invoiced'||r.from==='Reminded') && r.ts<=mv.ts; }).reduce(function(s,r){ return s+r.days; },0);
    var x=byKey[mv.key]||{}, who=String(x.contactName||'').trim()||'(no supervisor)'; (sig[who]=sig[who]||[]).push(tot); });
  L.push('Days to get a signature, by supervisor:');
  var sk=Object.keys(sig).sort(function(a,b){ return avg(sig[b])-avg(sig[a]); });
  sk.forEach(function(k){ L.push('   • '+k+': '+avg(sig[k])+' days avg  ('+sig[k].length+' invoice'+(sig[k].length===1?'':'s')+', slowest '+Math.max.apply(null,sig[k])+')'); });
  if(!sk.length) L.push('   (no signatures logged yet)');
  L.push('');
  var cyc={}; paid.forEach(function(x){ var pd=x.paidDate||((moves.filter(function(mv){ return mv.key===String(x.inv||x.poReq) && mv.to==='Paid'; })[0]||{}).ts||'').slice(0,10);
    if(!x.date||!pd) return; var d=dayDiff_(x.date,pd); (cyc[x.operator||'—']=cyc[x.operator||'—']||[]).push(d); });
  L.push('PO Request → Paid, by operator (jobs paid this month):');
  var ck=Object.keys(cyc).sort(function(a,b){ return avg(cyc[b])-avg(cyc[a]); });
  ck.forEach(function(k){ L.push('   • '+k+': '+avg(cyc[k])+' days avg  ('+cyc[k].length+')'); });
  if(!ck.length) L.push('   (nothing paid with a date yet)');
  L.push('');
  var od=overdueCards_(data,new Date());
  L.push('Overdue right now ('+od.length+'):');
  od.slice(0,15).forEach(function(o){ L.push('   • '+(o.x.inv||o.x.poReq)+'   '+o.x.operator+' - '+o.x.location+'   '+STAGE_LABEL[o.st]+' '+o.d+' days (overdue at '+o.late+')'); });
  L.push(''); L.push('Stage tracking started 12/4/2026, so the first reports are thin. Every column move is in the "'+STAGE_LOG_TAB+'" tab.');
  var subject='Billing turnaround — '+label;
  if(!preview) GmailApp.sendEmail(AUTOPILOT.DIGEST_TO, subject, L.join('\n'), {name:'Revolution Billing Autopilot'});
  return {subject:subject, body:L.join('\n')};
}
function turnaroundMonthly_(){                                              // first autopilot run of each month → last month's report
  var pr=PropertiesService.getScriptProperties(), ym=Utilities.formatDate(new Date(),sheetTz_(),'yyyy-MM'), last=pr.getProperty('TURNAROUND_SENT');
  if(!last){ pr.setProperty('TURNAROUND_SENT',ym); return 'turnaround: armed, first report next month'; }   // first run after deploy: don't send an empty one
  if(last===ym) return 'turnaround: already sent for '+ym;
  turnaroundReport_(false,-1); pr.setProperty('TURNAROUND_SENT',ym); return 'turnaround: sent';
}

var AUTOPILOT = {
  MODE: 'draft',                                 // 'draft' = create drafts to review (safe default) · 'send' = auto-send
  DIGEST_TO: 'cfacchine@revolution-es.com',      // who gets the daily AR digest
  HOUR: 7,                                        // trigger hour (local)
  SIG_DAYS: 7,                                    // (unused since 2026-12-04: signature reminders follow REMIND.FIRST_AFTER_DAYS / REPEAT_EVERY_DAYS)
  COLLECT_DAYS: 20,                               // collections reminder after N days unpaid
  ESCALATE_DAYS: 60,                              // flag in digest for escalation
  AGING_PO_DAYS: 10,                              // PO Requests with no invoice this old → flag in digest
  REMIND_EVERY_DAYS: 7,                           // don't re-remind the same invoice more often than this
  CC: [],                                        // fallback only; real CC lists come from the Email Lists tab
  LOG_TAB: 'Autopilot Log'
};

function installAutopilot(){
  removeAutopilot();
  ScriptApp.newTrigger('autopilotRun').timeBased().everyDays(1).atHour(AUTOPILOT.HOUR).create();
  return 'Autopilot installed — runs daily ~'+AUTOPILOT.HOUR+':00. Current MODE: '+AUTOPILOT.MODE+(AUTOPILOT.MODE==='draft'?' (drafts only — review in Gmail).':' (auto-send).');
}
function removeAutopilot(){
  var n=0; ScriptApp.getProjectTriggers().forEach(function(t){ if(t.getHandlerFunction()==='autopilotRun'){ ScriptApp.deleteTrigger(t); n++; } });
  return 'Removed '+n+' autopilot trigger(s).';
}
function autopilotPreview(){ return autopilotRun(true); }   // dry-run: sends/drafts NOTHING, returns what it would do

function autopilotRun(preview){
  if(preview!==true) return withJobLock_('autopilotRun', function(){ return autopilotRun_(false); });   // C4 (a time trigger passes an event object, not true)
  return autopilotRun_(true);
}
function autopilotRun_(preview){
  var data=getSummary_().rows, log=apLog_(), today=new Date();
  var em = preview ? null : getEmails_();                        // CC lists from the Email Lists tab (once per run)
  var did={sig:0,collect:0,skipped:0}, escalations=[], agingPO=[];
  var drafts=null; try{ drafts=pendingReminderDrafts_(); }catch(e){ drafts=null; }
  var rem={sent:[],drafted:[],waiting:[],noEmail:[],failed:[],would:[],held:[],signedIn:[]};
  data.forEach(function(x){
    if(String(x.paid)==='Yes') return;
    var age=apDays_(x.date,today);
    var key=String(x.inv||x.poReq||'').toLowerCase(); if(!key) return;
    if(x.inv && age>=AUTOPILOT.ESCALATE_DAYS) escalations.push(x);
    if(!x.inv && x.poReq && age>=AUTOPILOT.AGING_PO_DAYS) agingPO.push(x);
    if(x.inv && String(x.signed)!=='Yes'){                                     // signature reminders → the original invoice thread (2026-12-04)
      var due=reminderDue_(x,drafts,today,log); if(!due) return;
      if(due.skip){ rem[due.skip].push(x); return; }
      if(preview){ rem.would.push(x.inv+' '+(due.mode==='send'?'SEND':'DRAFT')+' ('+due.why+')'); return; }
      try{ var rr=remindInvoice_(x,due.mode,due.why);
        if(rr.ok){ rem[rr.mode==='send'?'sent':'drafted'].push(x); did.sig++; }
        else if(rr.reason==='no-thread') rem.noEmail.push(x); else rem.failed.push(x.inv+' ('+(rr.error||rr.reason)+')'); }
      catch(e){ rem.failed.push(x.inv+' ('+(e&&e.message||e)+')'); }
      return; }
    if(!(x.inv && age>=AUTOPILOT.COLLECT_DAYS)) return;                        // collections (signed, still unpaid): unchanged
    var last=log[key]; if(last && apDays_(last,today)<AUTOPILOT.REMIND_EVERY_DAYS){ did.skipped++; return; }
    if(preview){ did.collect++; return; }
    if(apSendReminder_(x,'collections',em)){ did.collect++; apLogWrite_(key,today,'collections',x.inv||x.poReq); }
  });
  var calls={token:false,created:[],would:[],already:0,failed:[]}; try{ calls=callTasks_(data,!!preview); }catch(e){ calls.failed.push(String(e)); }
  var overdue=overdueCards_(data,today);
  if(!preview){ apSendDigest_(did, escalations, agingPO, data, {overdue:overdue, calls:calls, rem:rem}); try{ turnaroundMonthly_(); }catch(e){} }
  return { mode:AUTOPILOT.MODE, preview:!!preview, signatureReminders:did.sig, collectionsReminders:did.collect, skippedRecentlyReminded:did.skipped, escalations:escalations.length, agingPORequests:agingPO.length,
    overdueInPipeline:overdue.length, callTasks:(calls.created.length||calls.would.length), callTaskList:calls.created.concat(calls.would),
    reminders:{would:rem.would, sent:rem.sent.map(function(x){return x.inv;}), drafted:rem.drafted.map(function(x){return x.inv;}), waitingInDrafts:rem.waiting.map(function(x){return x.inv;}), heldForWeekday:rem.held.map(function(x){return x.inv;}), signedCopyIn:rem.signedIn.map(function(x){return x.inv;}), failed:rem.failed} };
}

function apSendReminder_(x,type,em){
  try{
    var to=x.contactEmail||''; if(!to) return false;                       // need a supervisor email to send to
    var E=apReminderEmail_(x,type), subj=E.subj, body=E.body;
    var cc=((type==='collections')?(em&&em.collections):(em&&em.reminder))||AUTOPILOT.CC;   // Collections CC for past-due, Reminder CC for signature
    var opts={ cc: cc.filter(function(e){return e.toLowerCase()!==to.toLowerCase();}).join(','), name:'Revolution Energy Services' };
    var atts=[]; var p1=apFetchPdf_(x.pdfUrl); if(p1) atts.push(p1); var p2=apFetchPdf_(x.poPdf); if(p2) atts.push(p2); if(atts.length) opts.attachments=atts;   // invoice + approved-PO PDF
    if(AUTOPILOT.MODE==='send') GmailApp.sendEmail(to,subj,body,opts); else GmailApp.createDraft(to,subj,body,opts);
    updateRow_({inv:x.inv, poReq:x.poReq, field:'reminder', value:'Yes'});
    return true;
  }catch(e){ return false; }
}
/* ONE reminder template (Chad, 2026-10-06) — identical to reminder() in index.html. Plain text, no escalation ladder.
   Autopilot only drafts 7+ days after the original request, so the "*** … ***" header and the "{d} days outstanding" line (both only past the original request) are always included. */
var REMINDER_SIG = 'Chad M. Facchine\nRevolution Energy Services, Inc\nP 814.509.0030 | E CFacchine@revolution-es.com';
function apReminderEmail_(x,type){
  var unitShort=(x.unit==='755')?'Equipment Service (755)':'Operations (765)';
  var unitLong =(x.unit==='755')?'Evolution Well Services - 755':'Evolution Well Services Operating LLC - 765';
  var T = (type==='signature')         ? {head:'*** PLEASE SIGN AND RETURN ***', ask:'Please review and SIGN AND RETURN the attached invoice.'}
        : (String(x.poAssigned)!=='Yes') ? {head:'*** PO NEEDED ***',            ask:'Please assign a PO to the attached invoice.'}
        :                                {head:'*** PAYMENT STATUS ***',       ask:'Please advise on the payment status of the attached invoice.'};
  var d=dayDiff_(x.date,new Date())||0;                     // whole calendar days, same as the Pipeline cards (apDays_ rounds up after noon)
  var m=String(x.date||'').match(/^(\d{4})-(\d{2})-(\d{2})/), dt=m?(Number(m[2])+'/'+Number(m[3])+'/'+m[1]):String(x.date||'');
  var amt='$'+(Number(x.amount)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  var subj=x.operator+' - '+x.location+' - '+x.disc+' - '+unitShort+' - Fleet # '+x.fleet+' - Invoice # '+x.inv;
  var body=(d>0?(T.head+'\n\nThis invoice is now '+d+' days outstanding.\n\n'):'')+T.ask
    +'\n\nBilling Unit : '+unitLong+'\n\nInvoice # '+x.inv+'\n'+x.operator+' - '+x.location+' - Fleet # '+x.fleet
    +'\nAmount: '+amt+'\nInvoice date: '+dt+'\n\nPlease let me know if you have any questions.\n\n'+REMINDER_SIG;
  return {subj:subj, body:body};
}
function apFetchPdf_(url){ try{ if(!url) return null; var m=String(url).match(/[-\w]{25,}/); return m?DriveApp.getFileById(m[0]).getBlob():null; }catch(e){ return null; } }
function esc_(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function apSendDigest_(did, escalations, agingPO, data, extra){
  var open=data.filter(function(x){return String(x.paid)!=='Yes' && x.inv;});
  var outstanding=open.reduce(function(a,x){return a+(Number(x.amount)||0);},0);
  var L=[];
  L.push('BILLING AUTOPILOT — '+(AUTOPILOT.MODE==='send'?'reminders auto-sent':'reminder drafts created for review')+'   ('+fmtDate_(new Date())+')');
  L.push('');
  L.push('Reminders this run:  '+did.sig+' signature · '+did.collect+' collections'+(did.skipped?('   ('+did.skipped+' skipped — reminded within '+AUTOPILOT.REMIND_EVERY_DAYS+' days)'):''));
  L.push('Open invoices: '+open.length+'      Outstanding: $'+Math.round(outstanding).toLocaleString());
  L.push('');
  var X=extra||{}, od=X.overdue||[], calls=X.calls, R=X.rem;
  if(R){ var one=function(x,tail){ return '   • '+x.inv+'   '+x.operator+' - '+x.location+(tail?'   '+tail:''); };
    var lost=R.noEmail.filter(function(x){ return apDays_(x.date,new Date())>=REMIND.FIRST_AFTER_DAYS; });
    if(R.sent.length||R.drafted.length||R.waiting.length||R.failed.length||lost.length||(R.held||[]).length||(R.signedIn||[]).length){ L.push('REMINDERS — replies in the original invoice email thread');
      if((R.signedIn||[]).length){ L.push('  Not reminded — signed copy already filed. Open it and Mark signed:'); R.signedIn.forEach(function(x){ L.push(one(x,'')); }); }
      if((R.held||[]).length){ L.push('  Due, held for the next business day (no sends on weekends or holidays):'); R.held.forEach(function(x){ L.push(one(x,'')); }); }
      if(R.sent.length){ L.push('  Sent (1st reminder):'); R.sent.forEach(function(x){ L.push(one(x,'to '+(x.contactName||'the supervisor'))); }); }
      if(R.drafted.length){ L.push('  Drafted — review and send from Gmail ▸ Drafts:'); R.drafted.forEach(function(x){ L.push(one(x,'')); }); }
      if(R.waiting.length){ L.push('  Still waiting in Gmail ▸ Drafts (not sent yet):'); R.waiting.forEach(function(x){ L.push(one(x,'')); }); }
      if(lost.length){ L.push('  Not reminded — no invoice email found in Sent mail:'); lost.forEach(function(x){ L.push(one(x,'')); }); }
      if(R.failed.length) L.push('  Failed: '+R.failed.join(', '));
      L.push(''); } }
  if(od.length){ L.push('OVERDUE IN THE PIPELINE ('+od.length+') — past each column\'s target');
    od.slice(0,25).forEach(function(o){ var x=o.x;
      L.push('   • '+(x.inv||x.poReq)+'   '+x.operator+' - '+x.location+'   '+STAGE_LABEL[o.st]+' '+o.d+' days (overdue at '+o.late+')'
        +(o.st==='reminded'?('  — call '+(x.contactName||'the supervisor')+(x.contactPhone?' '+x.contactPhone:'')):'')); });
    L.push(''); }
  if(calls && (calls.created.length||calls.would.length||calls.failed.length)){
    if(calls.created.length) L.push('Todoist call tasks added: '+calls.created.length);
    else if(calls.would.length && !calls.token) L.push('Call tasks waiting ('+calls.would.length+') — add TODOIST_TOKEN in Script Properties to have them created in Todoist.');
    if(calls.failed.length) L.push('Call tasks that failed: '+calls.failed.join(', '));
    L.push(''); }
  if(escalations.length){ L.push('** ESCALATE — '+escalations.length+' invoice(s) past '+AUTOPILOT.ESCALATE_DAYS+' days **');
    escalations.sort(function(a,b){return apDays_(b.date,new Date())-apDays_(a.date,new Date());}).slice(0,25).forEach(function(x){
      L.push('   • '+x.inv+'   '+x.operator+' - '+x.location+'   $'+(Number(x.amount)||0).toLocaleString()+'   ('+apDays_(x.date,new Date())+' days)'); }); L.push(''); }
  if(agingPO.length){ L.push('PO Requests awaiting an invoice ('+agingPO.length+'):');
    agingPO.slice(0,25).forEach(function(x){ L.push('   • '+x.poReq+'   '+x.operator+' - '+x.location+'   ('+apDays_(x.date,new Date())+' days)'); }); L.push(''); }
  if(AUTOPILOT.MODE!=='send') L.push('MODE = draft — open Gmail ▸ Drafts to review and send. Set AUTOPILOT.MODE="send" for full autopilot.');
  GmailApp.sendEmail(AUTOPILOT.DIGEST_TO, 'Billing Autopilot — '+open.length+' open · $'+Math.round(outstanding).toLocaleString()+' outstanding', L.join('\n'), {name:'Revolution Billing Autopilot'});
}

function apLog_(){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(AUTOPILOT.LOG_TAB), map={};
  if(!sh || sh.getLastRow()<2) return map;
  sh.getRange(2,1,sh.getLastRow()-1,2).getValues().forEach(function(r){ var k=String(r[1]||'').toLowerCase(), d=r[0];
    if(k && d instanceof Date && (!map[k]||d>map[k])) map[k]=d; });
  return map;
}
function apLogWrite_(key,date,type,label){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(AUTOPILOT.LOG_TAB);
  if(!sh){ sh=ss.insertSheet(AUTOPILOT.LOG_TAB); sh.appendRow(['Date','Key','Type','Doc','Mode']); }
  sh.appendRow([date,key,type,label,AUTOPILOT.MODE]);
}
function apDays_(d,today){ if(!d) return 0; var dd=(d instanceof Date)?d:new Date(String(d)+'T00:00:00'); if(isNaN(dd.getTime())) return 0; return Math.max(0,Math.round((today-dd)/86400000)); }

/*************************************************************************************************
 * GMAIL AUTO-FILE (#1) — verified (2026-10-04).
 *   Looks at every PDF attachment received in the last LOOKBACK_DAYS (not just the inbox, not our own sends),
 *   OCRs it and decides from the DOCUMENT ITSELF what it is:
 *     • Approved customer PO  — says "Purchase Order", carries an EWS-PO-#### / EWSO-PO-#### number, and ties to a
 *       job by a PO Request # printed on it, or a PO # already on the tracker, or (thread's PO Request # + amount +
 *       operator all agreeing). → 2 · Customer POs, flag "Customer PO EWS-PO-#### received — confirm".
 *     • Signed invoice — our invoice (Revolution Energy letterhead + an invoice # on the tracker + the amount or
 *       operator on it), NOT byte-identical to the copy we sent, with some sign it was signed (the email / file name
 *       says signed/approved/signature/scan, or an e-signature stamp). → 4 · Signed Invoices.
 *   Skipped quietly: our own PO Requests / unsigned invoices echoed back, PDFs that are none of the above.
 *   Needs review (Gmail label + Inbox Log, nothing filed): anything that looks like one of the two but fails a check,
 *   or a row that already has a PO / signed PDF linked.
 *   Never flips PO / Signed / Paid. Mark PO received / Mark signed clear the flag (and fill a blank PO # from it).
 *
 *   Needs Services ▸ + ▸ Drive API (for OCR).
 *   Run ▸ inboxScanPreview   → what it WOULD do, writes nothing (no log, no labels).
 *   Run ▸ scanInbox          → for real.
 *   Run ▸ installInboxScan   → every EVERY_HOURS hour(s).      Run ▸ removeInboxScan → stop.
 *************************************************************************************************/
function inboxScanPreview(){ var r=scanInbox_(true)+'\n\n'+apPaidSafe_(true)+'\n\n'+poReqLabelSafe_(true); Logger.log(r); return r; }
/* C4 (2026-12-04): every job that writes the tracker takes the same script lock as the website's saves, so a
   save, a void and an hourly/daily job can never interleave. If the lock is busy the job skips this run and
   the next run picks the work up (the website retries a busy save on its own). */
var JOB_LOCK_WAIT_MS=60000;
function withJobLock_(name,fn){
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(JOB_LOCK_WAIT_MS)){ var m=name+': skipped — a save or another job held the lock for '+(JOB_LOCK_WAIT_MS/1000)+' s. The next run will pick it up.'; console.warn(m); Logger.log(m); return m; }
  try{ return fn(); } finally{ lock.releaseLock(); }
}
function scanInbox(){ return withJobLock_('scanInbox', scanInboxLocked_); }
function scanInboxLocked_(){ var r=scanInbox_(false)+'\n\n'+apPaidSafe_(false)+'\n\n'+poReqLabelSafe_(false)+'\n\n'+sentDateSafe_(false); Logger.log(r); return r; }

/* Invoice Sent Date (2026-12-04): each hourly scanInbox run reads your Sent mail for invoice emails (an "Invoice_510088.pdf" /
   "Invoice 510088 - ….pdf" attachment on an email that asks to "review the attached invoice") and stamps that invoice's
   Invoice Sent Date with the day it went out — only when the cell is blank, earliest send wins. Reminder, collections and
   statement emails are ignored. The first run looks back SENT_DATES.BACKFILL_DAYS, after that SENT_DATES.LOOKBACK_DAYS.
   Run ▸ sentDatePreview to see what it would stamp; Run ▸ stampSentDates to do it now. */
var SENT_DATES={ LOOKBACK_DAYS:14, BACKFILL_DAYS:120, MAX_THREADS:200 };
function stampSentDates(){ return withJobLock_('stampSentDates', function(){ var r=sentDateSafe_(false); Logger.log(r); return r; }); }
function sentDatePreview(){ var r=sentDateSafe_(true); Logger.log(r); return r; }
function sentDateSafe_(preview){ try{ return stampSentDates_(preview); }catch(e){ return 'Invoice Sent Date stamp failed: '+e; } }
function sentInvoiceNumbers_(name){ var m=String(name||'').match(/invoice[\s_#-]*(\d{5,6})(?!\d)/i); return m?m[1]:''; }
function isOriginalInvoiceEmail_(body){ body=String(body||'');
  return /review the attached invoice/i.test(body) && !/days outstanding|PLEASE SIGN AND RETURN|PAYMENT STATUS|PO NEEDED|statement of account/i.test(body); }
function isReminderEmail_(body){ return /PLEASE SIGN AND RETURN|days outstanding/i.test(String(body||'')); }
function invoiceNumsIn_(msg){ var m=String(msg.getSubject()||'').match(/invoice\s*#\s*(\d{5,6})(?!\d)/i); if(m) return [m[1]];
  return msg.getAttachments({includeInlineImages:false}).map(function(a){ return sentInvoiceNumbers_(a.getName()); }).filter(String); }
// "From me" = this account's address + its Gmail aliases. Not Session.getEffectiveUser(): that needs a new OAuth scope, and a new
// scope stops the hourly scanInbox / daily autopilot triggers until someone re-authorizes in the editor.
function myAddresses_(){ return [String(AUTOPILOT.DIGEST_TO||'').toLowerCase()].concat((GmailApp.getAliases()||[]).map(function(a){ return String(a).toLowerCase(); })).filter(String); }
function fromMe_(msg,me){ var f=String(msg.getFrom()||'').toLowerCase(); return me.some(function(e){ return f.indexOf(e)>=0; }); }
/* Reminder drafts still sitting in Gmail ▸ Drafts: invoice # → {day, threadId}. Any thread, so an old-style draft counts too. */
function pendingReminderDrafts_(){ var out={};
  GmailApp.getDrafts().forEach(function(d){ try{ var m=d.getMessage(), n=(String(m.getSubject()||'').match(/invoice\s*#\s*(\d{5,6})(?!\d)/i)||[])[1];
    if(!n || !isReminderEmail_(m.getPlainBody())) return; var day=isoDay_(m.getDate());
    if(!out[n] || day>out[n].day) out[n]={day:day, threadId:m.getThread().getId()}; }catch(e){} });
  return out; }
/* Tracker columns the reminder flow keeps (added at the end of the header the first time). */
function ensureTrackerCols_(X,labels){ var out={}, lc=X.sh.getLastColumn();
  Object.keys(labels).forEach(function(k){ var c=col_(X.m,A[k]);
    if(c<0){ c=lc++; X.sh.getRange(X.hr+1,c+1).setValue(labels[k]); X.m[String(labels[k]).toLowerCase()]=c; try{ delete HDR_MEMO_[X.sh.getName()]; }catch(e){} }
    out[k]=c; });
  return out; }
var REMINDER_COLS={invThread:'Invoice Thread', lastReminder:'Last Reminder', remindersSent:'Reminders Sent', reminderDraft:'Reminder Draft'};
/* New columns copy the date format of the column to their left, so a count of 3 in Reminders Sent showed (and read back) as
   1/2/1900. countVal_ turns such a date back into its count; fixReminderColFormats_ keeps the count a plain number and the
   thread id plain text (a thread id that happens to be all digits must not turn into a number or a date). */
var REMINDER_FMT={invThread:'@', remindersSent:'0'};
function countVal_(v){
  if(v instanceof Date){ var d=Math.round((v.getTime()-Date.UTC(1899,11,30))/86400000); return d>0 && d<1000 ? d : 0; }   // serial day # = the count
  var n=Number(v); return isFinite(n) && n>0 && n<1000 ? Math.round(n) : 0; }
function fixReminderColFormats_(X,C){
  try{ var rows=X.sh.getMaxRows()-X.hr-1; if(rows<1) return;
    Object.keys(REMINDER_FMT).forEach(function(k){ var c=C[k]; if(c==null || c<0) return;
      var rg=X.sh.getRange(X.hr+2,c+1,rows,1); if(rg.getCell(1,1).getNumberFormat()!==REMINDER_FMT[k]) rg.setNumberFormat(REMINDER_FMT[k]); });
  }catch(e){} }

/* Invoice mail sweep (hourly, inside scanInbox; replaces the 12/4 sent-date-only version). From your Sent mail it records, per invoice:
     Invoice Sent Date + Invoice Thread  ← the original invoice email ("review the attached invoice"), earliest wins, blank cells only
     Last Reminder + Reminders Sent      ← reminder emails ("PLEASE SIGN AND RETURN" / "days outstanding") sent after the stored date
     Reminder Draft                      ← set while a reminder draft waits in Gmail ▸ Drafts, cleared once it's sent or deleted
   A reminder you sent yourself also moves the card to Reminded. First run looks back SENT_DATES.BACKFILL_DAYS, then LOOKBACK_DAYS. */
function stampSentDates_(preview){
  var X=trackerIndex_(); if(!X) return 'Invoice mail: Billing Tracker tab not found.';
  var cSent=col_(X.m,A.sentDate), cRem=col_(X.m,A.reminder); if(cSent<0) return 'Invoice mail: no "Invoice Sent Date" column.';
  var C=preview?{invThread:col_(X.m,A.invThread),lastReminder:col_(X.m,A.lastReminder),remindersSent:col_(X.m,A.remindersSent),reminderDraft:col_(X.m,A.reminderDraft)}:ensureTrackerCols_(X,REMINDER_COLS);
  if(!preview) fixReminderColFormats_(X,C);
  var pr=PropertiesService.getScriptProperties(), first=!pr.getProperty('INVOICE_MAIL_BACKFILLED'), days=first?SENT_DATES.BACKFILL_DAYS:SENT_DATES.LOOKBACK_DAYS;   // own key: the 12/4 v2 sweep backfills threads + reminders once
  var me=myAddresses_(), orig={}, rems={};
  GmailApp.search('in:sent subject:invoice newer_than:'+days+'d',0,SENT_DATES.MAX_THREADS).forEach(function(th){
    th.getMessages().forEach(function(msg){
      if((msg.isDraft && msg.isDraft()) || !fromMe_(msg,me)) return;
      var body=msg.getPlainBody(), kind=isOriginalInvoiceEmail_(body)?'orig':(isReminderEmail_(body)?'rem':''); if(!kind) return;
      var nums=invoiceNumsIn_(msg); if(!nums.length) return;
      var d=msg.getDate();
      nums.forEach(function(n){ if(kind==='orig'){ if(!orig[n] || d<orig[n].d) orig[n]={d:d, thread:th.getId()}; }
        else (rems[n]=rems[n]||{})[msg.getId()]=d; }); }); });
  var drafts={}; try{ drafts=pendingReminderDrafts_(); }catch(e){}
  var cellAt=function(r,c){ var v=(c>=0 && X.vals[r])?X.vals[r][c]:''; return v==null?'':v; }, dispAt=function(r,c){ return String((c>=0 && X.disp[r] && X.disp[r][c]!=null)?X.disp[r][c]:'').trim(); };
  var writes=[], out={sent:[],thread:[],rem:[],draft:[]};
  Object.keys(X.byInv).forEach(function(n){ var r=X.byInv[n], o=orig[n], rm=rems[n], dr=drafts[n];
    if(o && !dispAt(r,cSent)){ writes.push([r,cSent,isoDay_(o.d)]); out.sent.push(n+' → '+isoDay_(o.d)); }
    if(o && C.invThread>=0 && !String(cellAt(r,C.invThread)).trim()){ writes.push([r,C.invThread,o.thread]); out.thread.push(n); }
    if(rm && C.lastReminder>=0){ var lastIso=dispToIso_(dispAt(r,C.lastReminder))||'';
      var newer=Object.keys(rm).map(function(k){ return isoDay_(rm[k]); }).filter(function(x){ return !lastIso || x>lastIso; }).sort();
      if(newer.length){ var newest=newer[newer.length-1];
        writes.push([r,C.lastReminder,newest]); writes.push([r,C.remindersSent,countVal_(cellAt(r,C.remindersSent))+newer.length]);
        if(cRem>=0 && !String(cellAt(r,cRem)).trim()) writes.push([r,cRem,'X']);
        out.rem.push(n+' → '+newest+' (+'+newer.length+')'); } }
    if(C.reminderDraft>=0){ var cur=dispToIso_(dispAt(r,C.reminderDraft))||'';
      if(dr && cur!==dr.day){ writes.push([r,C.reminderDraft,dr.day]); out.draft.push(n+' waiting'); }
      else if(!dr && cur){ writes.push([r,C.reminderDraft,'']); out.draft.push(n+' cleared'); } } });
  if(!preview){ writes.forEach(function(w){ X.sh.getRange(w[0]+1,w[1]+1).setValue(w[2]); });
    if(first) pr.setProperty('INVOICE_MAIL_BACKFILLED',isoDay_(new Date())); if(writes.length) bustCache_(); }
  var verb=preview?'WOULD ':'';
  return 'Invoice mail (looked back '+days+' days): '+verb+'sent dates '+out.sent.length+(out.sent.length?' ['+out.sent.join(', ')+']':'')
    +' · threads '+out.thread.length+' · reminders '+out.rem.length+(out.rem.length?' ['+out.rem.join(', ')+']':'')
    +' · drafts '+out.draft.length+(out.draft.length?' ['+out.draft.join(', ')+']':'')+'.';
}

/* ✉ Reminders in the ORIGINAL invoice thread (Chad, 2026-12-04). A reminder is a reply in the thread the invoice went out in:
   To/Cc = the original email's recipients without you, In-Reply-To/References = the original message, and the original
   PDFs (invoice, approved PO, tally sheet) copied onto it so they're on the reminder itself. Built once through the Gmail API
   with this script's own sign-in (ScriptApp.getOAuthToken: no new permission). GmailApp's reply-all can't be used: on your
   own sent email it puts you in To, and editing the draft afterwards can unhook it from the thread.
   Schedule (daily autopilot): 1st reminder FIRST_AFTER_DAYS after the invoice email went out (FIRST_MODE),
   then a new draft REPEAT_EVERY_DAYS after the last reminder actually went out — never while one is still waiting in Drafts. */
var REMIND={ FIRST_AFTER_DAYS:7, REPEAT_EVERY_DAYS:7, FIRST_MODE:'send', REPEAT_MODE:'draft', REATTACH:true, SEND_WEEKDAYS_ONLY:true };
/* Chad 2026-12-04: reminders in the original invoice thread may be SENT without review (an exception to his draft-only rule),
   on weekdays only. A send that comes due on Saturday/Sunday waits for Monday's run. Drafts can be made any day. */
function isWeekend_(d){ var iso=isoDay_(d||new Date()); var dow=new Date(Date.UTC(+iso.slice(0,4),+iso.slice(5,7)-1,+iso.slice(8,10))).getUTCDay(); return dow===0||dow===6; }
/* US holidays the auto-send skips (observed dates: Sat → Fri, Sun → Mon). 2026-12-04 */
function isHoliday_(d){ var iso=isoDay_(d||new Date()); if(!iso) return false; var y=+iso.slice(0,4), H={};
  var put=function(m,day){ var dt=new Date(Date.UTC(y,m-1,day)), w=dt.getUTCDay(); if(w===6) dt.setUTCDate(dt.getUTCDate()-1); if(w===0) dt.setUTCDate(dt.getUTCDate()+1); H[dt.toISOString().slice(0,10)]=1; };
  var nth=function(m,dow,n){ var dt=new Date(Date.UTC(y,m-1,1)); while(dt.getUTCDay()!==dow) dt.setUTCDate(dt.getUTCDate()+1); dt.setUTCDate(dt.getUTCDate()+7*(n-1)); H[dt.toISOString().slice(0,10)]=1; };
  var last=function(m,dow){ var dt=new Date(Date.UTC(y,m,0)); while(dt.getUTCDay()!==dow) dt.setUTCDate(dt.getUTCDate()-1); H[dt.toISOString().slice(0,10)]=1; };
  put(1,1); last(5,1); put(7,4); nth(9,1,1); nth(11,4,4); put(12,25); var ny=new Date(Date.UTC(y+1,0,1)); if(ny.getUTCDay()===6) H[y+'-12-31']=1;
  return !!H[iso]; }
/* Has anyone outside Revolution written in this thread after our original invoice email? (2026-12-04) */
function customerReplied_(orig,me){
  try{ var t0=orig.getDate().getTime(); return orig.getThread().getMessages().some(function(m){
      if((m.isDraft && m.isDraft()) || m.getDate().getTime()<=t0 || fromMe_(m,me)) return false;
      return !/@revolution-es\.com/i.test(String(m.getFrom()||'')); }); }catch(e){ return false; } }
var GMAIL_API='https://gmail.googleapis.com';
function gmailApiCheck(){ var r=UrlFetchApp.fetch(GMAIL_API+'/gmail/v1/users/me/profile',{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
  var msg='Gmail API '+r.getResponseCode()+': '+String(r.getContentText()).slice(0,300); Logger.log(msg); return msg; }
function findOriginalInvoiceMsg_(inv,threadId){
  var me=myAddresses_(), pick=function(th){ var best=null;
    th.getMessages().forEach(function(m){ if((m.isDraft && m.isDraft()) || !fromMe_(m,me)) return; if(invoiceNumsIn_(m).indexOf(inv)<0) return;
      if(!isOriginalInvoiceEmail_(m.getPlainBody())) return; if(!best || m.getDate()<best.getDate()) best=m; });
    return best; };
  if(threadId){ try{ var th=GmailApp.getThreadById(threadId); if(th){ var m0=pick(th); if(m0) return m0; } }catch(e){} }
  var best=null; GmailApp.search('in:sent subject:"Invoice # '+inv+'"',0,20).forEach(function(th){ var m=pick(th); if(m && (!best || m.getDate()<best.getDate())) best=m; });
  return best; }
function addrList_(s,me){ var out=[], seen={};
  String(s||'').split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).forEach(function(p){ p=p.trim(); if(!p) return;
    var e=String((p.match(/<([^>]+)>/)||[])[1]||p).trim().toLowerCase(); if(!e || seen[e] || me.indexOf(e)>=0) return; seen[e]=1; out.push(p); });
  return out; }
function mimeWord_(t){ t=String(t||''); return /^[\x20-\x7e]*$/.test(t)?t:'=?UTF-8?B?'+Utilities.base64Encode(Utilities.newBlob(t).getBytes())+'?='; }
function b64Lines_(bytes){ return Utilities.base64Encode(bytes).replace(/.{76}/g,'$&\r\n'); }
function buildReplyMime_(o){
  var b='rev'+Utilities.getUuid().replace(/-/g,''), L=['To: '+o.to.join(', ')];
  if(o.cc.length) L.push('Cc: '+o.cc.join(', '));
  L.push('Subject: '+mimeWord_(o.subject));
  if(o.inReplyTo){ L.push('In-Reply-To: '+o.inReplyTo); L.push('References: '+o.references); }
  L.push('MIME-Version: 1.0','Content-Type: multipart/mixed; boundary="'+b+'"','','--'+b,'Content-Type: text/plain; charset="UTF-8"','Content-Transfer-Encoding: base64','',b64Lines_(Utilities.newBlob(o.body).getBytes()));
  o.attachments.forEach(function(a){ var nm=mimeWord_(String(a.getName()||'attachment.pdf').replace(/"/g,''));
    L.push('--'+b,'Content-Type: '+(a.getContentType()||'application/octet-stream')+'; name="'+nm+'"','Content-Disposition: attachment; filename="'+nm+'"','Content-Transfer-Encoding: base64','',b64Lines_(a.getBytes())); });
  L.push('--'+b+'--',''); return L.join('\r\n'); }
function gmailUpload_(path,meta,mime){
  var b='meta'+Utilities.getUuid().replace(/-/g,'');
  var payload='--'+b+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+b+'\r\nContent-Type: message/rfc822\r\n\r\n'+mime+'\r\n--'+b+'--';
  var r=UrlFetchApp.fetch(GMAIL_API+'/upload/gmail/v1/users/me/'+path+'?uploadType=multipart',{method:'post', contentType:'multipart/related; boundary='+b, payload:payload, headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}, muteHttpExceptions:true});
  var code=r.getResponseCode(), j={}; try{ j=JSON.parse(r.getContentText()||'{}'); }catch(e){}
  if(code>=300) throw new Error('Gmail API '+code+': '+String((j.error&&j.error.message)||r.getContentText()).slice(0,240));
  return j; }
/* Make one reminder for invoice x: mode 'draft' (waits in Gmail ▸ Drafts) or 'send'. Returns {ok,…} or {ok:false, reason}. */
function remindInvoice_(x,mode,why){
  var inv=String(x.inv||'').trim(); if(!inv) return {ok:false, reason:'no-invoice', error:'Only invoices get reminders here.'};
  var orig=findOriginalInvoiceMsg_(inv,x.invThread);
  if(!orig) return {ok:false, reason:'no-thread', error:'The original invoice email for #'+inv+' is not in your Sent mail.'};
  var me=myAddresses_(), to=addrList_(orig.getTo(),me), cc=addrList_(orig.getCc(),me);
  if(mode==='send' && customerReplied_(orig,me)){ mode='draft'; why=(why?why+' · ':'')+'customer replied in the thread, drafted instead of sent'; }   // C2
  if(!to.length){ to=cc; cc=[]; } if(!to.length) return {ok:false, reason:'no-recipients', error:'The original email for #'+inv+' has no recipient besides you.'};
  var mid=String(orig.getHeader('Message-ID')||'').trim(), refs=String(orig.getHeader('References')||'').trim();
  var subj=String(orig.getSubject()||''); if(!/^re:/i.test(subj)) subj='Re: '+subj;
  var atts=REMIND.REATTACH?orig.getAttachments({includeInlineImages:false}).filter(function(a){ return /\.pdf$/i.test(a.getName()) || a.getContentType()==='application/pdf'; }):[];
  var mime=buildReplyMime_({to:to, cc:cc, subject:subj, inReplyTo:mid, references:(refs?refs+' ':'')+mid, body:apReminderEmail_(x,'signature').body, attachments:atts});
  var tid=orig.getThread().getId(), res=(mode==='send')?gmailUpload_('messages/send',{threadId:tid},mime):gmailUpload_('drafts',{message:{threadId:tid}},mime);
  markReminder_(inv,mode,tid);
  try{ apLogWrite_(inv.toLowerCase(), new Date(), mode==='send'?'reminder sent':'reminder draft', inv+(why?' · '+why:'')); }catch(e){}
  return {ok:true, mode:mode, threadId:tid, subject:subj, to:to, cc:cc, attachments:atts.map(function(a){ return a.getName(); }), id:String(res.id||'')};
}
function markReminder_(inv,mode,tid){
  var X=trackerIndex_(); if(!X) return; var r=X.byInv[inv]; if(r==null) return;
  var C=ensureTrackerCols_(X,REMINDER_COLS), cRem=col_(X.m,A.reminder), day=isoDay_(new Date()); fixReminderColFormats_(X,C);
  var cur=function(c){ var v=(c>=0 && X.vals[r])?X.vals[r][c]:''; return v==null?'':v; }, set=function(c,v){ if(c>=0) X.sh.getRange(r+1,c+1).setValue(v); };
  if(cRem>=0 && !String(cur(cRem)).trim()) set(cRem,'X');                       // card moves to Reminded
  if(tid && !String(cur(C.invThread)).trim()) set(C.invThread,tid);
  if(mode==='send'){ set(C.lastReminder,day); set(C.remindersSent,countVal_(cur(C.remindersSent))+1); set(C.reminderDraft,''); }
  else set(C.reminderDraft,day);
}
/* Is a reminder due for x today? → null, {skip:'waiting'|'noEmail'} or {mode, why}. */
function reminderDue_(x,drafts,today,log){
  var inv=String(x.inv||'');
  if(drafts ? drafts[inv] : x.reminderDraft) return {skip:'waiting'};
  if(String(x.sgnPdf||'').trim() || /sign/i.test(String(x.inboxFlag||''))) return {skip:'signedIn'};   // C2 (2026-12-04): signed copy already filed / waiting for Mark signed
  if(!x.sentDate) return {skip:'noEmail'};
  var due=null;
  if(String(x.reminderSent)!=='Yes' && !x.lastReminder){ var d=dayDiff_(x.sentDate,today);
    if(d>=REMIND.FIRST_AFTER_DAYS) due={mode:REMIND.FIRST_MODE, why:'1st reminder, '+d+' days after the invoice email'}; }
  else { var lg=log&&log[inv.toLowerCase()], last=x.lastReminder || (lg?isoDay_(lg):'') || x.stageSince || x.sentDate, dl=dayDiff_(last,today);
    if(dl>=REMIND.REPEAT_EVERY_DAYS) due={mode:REMIND.REPEAT_MODE, why:'reminder '+((countVal_(x.remindersSent)||1)+1)+', '+dl+' days after the last one'}; }
  if(due && due.mode==='send' && REMIND.SEND_WEEKDAYS_ONLY && (isWeekend_(today) || isHoliday_(today))) return {skip:'held'};   // weekday, non-holiday sends only
  return due;
}
/* "Send reminder" / "Remind again" on the site → one draft in the original thread (never sent from here). */
function remindAction_(p){
  var inv=String(p.inv||'').trim(), x=getSummary_().rows.filter(function(r){ return String(r.inv||'').trim()===inv; })[0];
  if(!x) return {ok:false, reason:'not-found', error:'Invoice #'+inv+' is not on the tracker.'};
  if(!p.force){ var dr=pendingReminderDrafts_()[inv]; if(dr) return {ok:false, reason:'draft-waiting', day:dr.day, error:'A reminder draft for #'+inv+' is already waiting in Gmail ▸ Drafts.'}; }
  try{ return remindInvoice_(x,'draft','button'); }catch(e){ return {ok:false, reason:'error', error:String(e&&e.message||e)}; }
}

/* PO Request label (2026.10.05-1): every run puts "Billing/PO Requests" on our own PO Request emails — the drafts the
   platform's Email button creates, and sent ones from the last LOOKBACK_DAYS — so they're grouped before you send them.
   Matches the platform's subject: "… - PO Request # EWS-POR-…". Labels only; never edits, sends or deletes.
   Run ▸ labelPoRequests to do it right now instead of waiting for the hourly run. */
function labelPoRequests(){ var r=poReqLabelSafe_(false); Logger.log(r); return r; }
function poReqLabelSafe_(preview){ try{ return labelPoRequests_(preview); }catch(e){ return 'PO Request label failed: '+e; } }
function labelPoRequests_(preview){
  var isPor=function(s){ return /PO\s*Request\s*#\s*EWSO?\s*-?\s*POR/i.test(String(s||'')); };
  var lab=preview?null:gmailLabel_(INBOX.LABEL_POREQ), done={}, n=0;
  var tag=function(th){ var id=th.getId(); if(done[id]) return; done[id]=1;
    if(th.getLabels().some(function(l){ return l.getName()===INBOX.LABEL_POREQ; })) return;
    if(!preview) th.addLabel(lab); n++; };
  GmailApp.getDrafts().forEach(function(d){ var m=d.getMessage(); if(m && isPor(m.getSubject())) tag(m.getThread()); });
  GmailApp.search('in:sent subject:"PO Request" newer_than:'+INBOX.LOOKBACK_DAYS+'d',0,100).forEach(function(th){
    if(isPor(th.getFirstMessageSubject())) tag(th); });
  return 'PO Requests: '+(preview?'WOULD label ':'labelled ')+n+' thread(s) "'+INBOX.LABEL_POREQ+'".';
}
function installInboxScan(){
  removeInboxScan();
  ScriptApp.newTrigger('scanInbox').timeBased().everyHours(INBOX.EVERY_HOURS).create();
  return 'Gmail auto-file installed — runs every '+INBOX.EVERY_HOURS+' hour(s). Preview any time with inboxScanPreview.'+
    (typeof Drive==='undefined'?'\n⚠ Add Services ▸ Drive API first — without it every PDF goes to Needs review.':'');
}
function removeInboxScan(){ var n=0; ScriptApp.getProjectTriggers().forEach(function(t){ if(t.getHandlerFunction()==='scanInbox'){ ScriptApp.deleteTrigger(t); n++; } }); return 'Removed '+n+' inbox trigger(s).'; }

function scanInbox_(preview){
  if(typeof Drive==='undefined') return 'The Gmail scan reads each PDF before filing it, which needs Services ▸ + ▸ Drive API. Nothing was scanned.';
  var T0=Date.now(), X=trackerIndex_(); if(!X) return 'Billing Tracker tab not found.';
  var seen=inboxSeen_(X.ss), root=DriveApp.getFolderById(DRIVE_ROOT), filed=[], review=[], skipped=0, timedOut=false, logRows=[];
  var q='has:attachment filename:pdf newer_than:'+INBOX.LOOKBACK_DAYS+'d -from:me -in:spam -in:trash '+
        '{"purchase order" PO invoice signed approved EWS-PO EWSO-PO EWS-POR}';
  var threads=GmailApp.search(q,0,INBOX.MAX_THREADS);
  for(var t=0;t<threads.length && !timedOut;t++){
    var th=threads[t], thSubj=th.getFirstMessageSubject()||'', msgs=th.getMessages(), lab='';
    for(var mi=0;mi<msgs.length && !timedOut;mi++){
      var msg=msgs[mi], mid=msg.getId(); if(seen[mid]) continue;                          // filed by the old scanner
      if(msg.isInTrash()) continue;
      var atts=msg.getAttachments({includeInlineImages:false}).filter(function(a){ return /\.pdf$/i.test(a.getName())||a.getContentType()==='application/pdf'; });
      for(var ai=0;ai<atts.length;ai++){
        var key=mid+'#'+ai; if(seen[key]) continue;
        if(Date.now()-T0>INBOX.TIME_BUDGET_MS){ timedOut=true; break; }
        var att=atts[ai], md5=md5Hex_(att.getBytes()), from=String(msg.getFrom()||'').replace(/.*</,'').replace('>','');
        var base=[key,'',new Date(),from,msg.getSubject()||'',att.getName()];
        if(/@revolution-es\.com$/i.test(from) && !/^\s*(fwd?|fw)\s*:/i.test(msg.getSubject()||'')){   // our own outbound (invoices / packages we send) — a forward is still checked
          if(!preview) logRows.push(base.concat(['skipped','sent by Revolution (not a forward)',md5])); skipped++; continue; }
        if(seen['md5:'+md5]){ logRows.push(base.concat(['skipped','same PDF already processed',md5])); skipped++; continue; }
        var v; try{ v=verifyInboxPdf_(X,att,msg,thSubj,md5); }catch(e){ v={d:'review',why:'error reading PDF: '+e}; }
        if(v.d==='file'){
          var p=rowFields_(X,pickRow_(X,v.rows),{date:isoDay_(msg.getDate())});
          if(v.action==='signed') p.inv=v.inv||p.inv;
          if(v.action==='custpo' && v.po) p.po=v.po;
          var fname=pdfFileName_(p,v.action), uf=unitFolder_(p.unit), where=uf?(uf+' / '+stageFolder_(v.action)):'EWS Billing (unit unknown)';
          if(preview){ filed.push(fname+'  →  '+where+'   ['+v.why+']   (from '+from+')'); seen['md5:'+md5]=1; continue; }
          var folder=billingFolder_(root,p,v.action); fname=uniqueName_(folder,fname);
          var url=folder.createFile(att.copyBlob().setName(fname)).getUrl();
          var already=v.rows.every(function(r){ return x_(cellVal_(X.vals[r],X.m,v.action==='signed'?A.signed:['po assigned']))==='Yes'; });
          linkFiled_(X,v.rows,v.action,url,already?false:v.flag);                   // already marked → just link the PDF, no confirm flag
          filed.push(fname+'  →  '+where+'   ['+v.why+']');
          base[1]=fname; logRows.push(base.concat(['filed',v.why,md5])); seen['md5:'+md5]=1; lab='filed';
        } else if(v.d==='review'){
          review.push(att.getName()+'  (from '+from+', "'+(msg.getSubject()||'')+'"): '+v.why);
          if(!preview){ logRows.push(base.concat(['needs review',v.why,md5])); if(lab!=='filed') lab='review'; }
        } else { skipped++; if(!preview) logRows.push(base.concat(['skipped',v.why,md5])); }
      }
    }
    if(!preview && lab){ try{ th.addLabel(gmailLabel_(lab==='filed'?INBOX.LABEL_FILED:INBOX.LABEL_REVIEW)); }catch(e){} }
  }
  if(!preview){ inboxLog_(X.ss,logRows); if(filed.length) bustCache_(); }
  var out=(preview?'WOULD file ':'Filed ')+filed.length+' PDF(s)'+(filed.length?':\n • '+filed.join('\n • '):'.');
  if(review.length) out+='\n\nNeeds review ('+review.length+') — not filed'+(preview?'':', labelled "'+INBOX.LABEL_REVIEW+'"')+':\n • '+review.join('\n • ');
  out+='\n\nSkipped '+skipped+' (not a customer PO / signed invoice, or already processed).';
  if(timedOut) out+='\n⏱ Stopped at the time limit — the next run continues.';
  return out+(preview?'\n\n(preview only — nothing written)':'');
}

/*************************************************************************************************
 * AP SUBMISSION → MARK PAID  (runs inside scanInbox, same hourly trigger)
 *   Morgan emails accountspayableEWS@evolutionws.com, cc Chad, with "signed invoice ##### and its
 *   corresponding PO EWS-PO-####" → that invoice is marked Paid (Paid = Yes, Status = Paid, Paid Date =
 *   email date if blank).
 *   Only touches a row that is in the Pipeline's "Signed · Awaiting payment" column (Signed = Yes, Paid ≠ Yes)
 *   AND whose PO # matches a PO # in the same email. Anything else → Inbox Log "needs review", nothing written.
 *   Run ▸ apPaidPreview → what it WOULD mark, writes nothing.
 *************************************************************************************************/
var AP_PAID = {
  FROM: 'mpuskarich@revolution-es.com',
  TO:   'accountspayableEWS@evolutionws.com',
  CC:   'cfacchine@revolution-es.com',
  LOOKBACK_DAYS: 21
};
function apPaidPreview(){ var r=scanApPaid_(true); Logger.log(r); return r; }
function apSeen_(ss){                                               // done = marked paid / skipped; a 'needs review' is re-checked every run (logged once)
  var sh=ss.getSheetByName(INBOX.LOG_TAB), map={}; if(!sh||sh.getLastRow()<2) return map;
  sh.getRange(2,1,sh.getLastRow()-1,8).getValues().forEach(function(r){ var k=String(r[0]); if(k.indexOf('ap:')!==0) return;
    if(/^(marked paid|skipped)$/.test(String(r[6]))) map[k]=1; map[k+'|'+String(r[7])]=1; });
  return map; }
function apPaidSafe_(preview){ try{ return scanApPaid_(preview); }catch(e){ return 'AP → Paid check failed: '+e; } }
function apPaidParse_(text){                                          // → {invs:[], pos:[]} from subject + body (quoted reply cut off)
  var T=String(text||'').toUpperCase(), pos=[], invs=[], m;
  var rxPo=/\b(EWSO?)\s*-?\s*PO\s*-?\s*(\d{3,6})\b/g;
  while((m=rxPo.exec(T))){ var pn=m[1]+'-PO-'+m[2]; if(pos.indexOf(pn)<0) pos.push(pn); }
  var noPo=T.replace(/\bEWSO?\s*-?\s*PO\s*-?\s*\d{3,6}\b/g,' ').replace(/\bEWSO?\s*-?\s*POR\s*-?\s*(?:[A-Z]{2}\s*-?\s*)?\d+/g,' ');
  var rxI=/\b(5[01]\d{3,4})\b/g; while((m=rxI.exec(noPo))){ if(invs.indexOf(m[1])<0) invs.push(m[1]); }
  return {invs:invs,pos:pos};
}
function scanApPaid_(preview){
  var X=trackerIndex_(); if(!X) return 'AP → Paid: Billing Tracker tab not found.';
  var seen=apSeen_(X.ss), done=[], review=[], logRows=[], wrote=false;
  var q='from:'+AP_PAID.FROM+' to:'+AP_PAID.TO+' cc:'+AP_PAID.CC+' newer_than:'+AP_PAID.LOOKBACK_DAYS+'d -in:trash -in:spam';
  var threads=GmailApp.search(q,0,50);
  threads.forEach(function(th){ th.getMessages().forEach(function(msg){
    var from=String(msg.getFrom()||'').replace(/.*</,'').replace('>','').toLowerCase();
    if(from!==AP_PAID.FROM.toLowerCase()) return;
    var hdr=(String(msg.getTo()||'')+' '+String(msg.getCc()||'')).toLowerCase();
    if(hdr.indexOf(AP_PAID.TO.toLowerCase())<0 || hdr.indexOf(AP_PAID.CC.toLowerCase())<0) return;
    var key='ap:'+msg.getId(); if(seen[key]) return;
    var subj=msg.getSubject()||'', body=String(msg.getPlainBody()||'').split(/\n\s*On .{5,200}wrote:|\n-{2,}\s*Forwarded message|\nFrom:\s/)[0];
    var P=apPaidParse_(subj+'\n'+body), when=isoDay_(msg.getDate());
    var base=[key,'',new Date(),from,subj,''], res=[];
    if(!P.invs.length || !P.pos.length){ res.push(['needs review','AP email: '+(!P.invs.length?'no invoice #':'no PO #')+' found']); }
    P.invs.forEach(function(inv){
      var r=X.byInv[inv];
      if(r==null){ res.push(['needs review','AP email: invoice '+inv+' not on the Billing Tracker tab']); return; }
      var rowPo=normId_(cellVal_(X.vals[r],X.m,A.po)).replace(/\D/g,''), poHit=P.pos.filter(function(p){ return p.replace(/\D/g,'')===rowPo; })[0];
      var paid=paid_(cellVal_(X.vals[r],X.m,A.paid))==='Yes' || /paid|collected/i.test(cellVal_(X.vals[r],X.m,A.status));
      var signed=x_(cellVal_(X.vals[r],X.m,A.signed))==='Yes';
      if(paid){ res.push(['skipped','AP email: invoice '+inv+' already paid']); return; }
      if(!rowPo || !poHit){ res.push(['needs review','AP email: invoice '+inv+' PO on row is '+(rowPo?cellVal_(X.vals[r],X.m,A.po):'blank')+', email says '+P.pos.join(', ')]); return; }
      if(!signed){ res.push(['needs review','AP email: invoice '+inv+' ('+poHit+') is not marked Signed — mark signed first']); return; }
      if(!preview){
        var row=r+1, c;
        if((c=col_(X.m,A.paid))>=0) X.sh.getRange(row,c+1).setValue('Yes');
        if((c=col_(X.m,A.status))>=0) X.sh.getRange(row,c+1).setValue('Paid');
        if((c=col_(X.m,A.paidDate))>=0 && !String(X.vals[r][c]||'').trim() && when) X.sh.getRange(row,c+1).setValue(when);
        wrote=true; }
      res.push(['marked paid','AP email '+when+': invoice '+inv+' + '+poHit+' match (was Signed · Awaiting payment)']);
    });
    res.forEach(function(x){
      if(x[0]==='marked paid') done.push(x[1]); else if(x[0]==='needs review') review.push(x[1]+'  ("'+subj+'")');
      if(!preview){ var k=x[0]==='needs review'?key+'#review':key; if(!seen[k+'|'+x[1]]) logRows.push([k].concat(base.slice(1),[x[0],x[1],''])); }
    });
  }); });
  if(!preview){ inboxLog_(X.ss,logRows); if(wrote) bustCache_(); }
  var out='AP → Paid: '+(preview?'WOULD mark ':'marked ')+done.length+' invoice(s) paid'+(done.length?':\n • '+done.join('\n • '):'.');
  if(review.length) out+='\nNeeds review ('+review.length+'), nothing written:\n • '+review.join('\n • ');
  return out+(preview?'\n(preview only — nothing written)':'');
}

/* Decide what one PDF attachment is. → {d:'file'|'review'|'skip', action, rows, inv, po, flag, why} */
function verifyInboxPdf_(X,att,msg,thSubj,md5){
  var raw=pdfTextBlob_(att.copyBlob());
  if(!raw) return {d:'review',why:'could not read the PDF (OCR returned nothing)'};
  var T=String(raw).toUpperCase().replace(/\s+/g,' ');
  var K=T.replace(/0/g,'O').replace(/[1|]/g,'I');                         // keyword copy: OCR reads O as 0 / I as 1 on scans
  var ctx=(thSubj+' '+(msg.getSubject()||'')+' '+att.getName()+' '+String(msg.getPlainBody()||'').slice(0,3000)).toUpperCase();
  var uniq=function(a){ return a.filter(function(x,i){ return a.indexOf(x)===i; }); };
  var porRows=function(s){ var o=[], m, rx=/EWSO?\s*-?\s*POR\s*-?\s*(?:[A-Z]{2}\s*-?\s*)?\d+/gi; while((m=rx.exec(s))){ var k=porNorm_(m[0]); if(X.byPoReq[k]) o=o.concat(X.byPoReq[k]); } return uniq(o); };
  var rowAmt=function(r){ return Number(String(cellVal_(X.vals[r],X.m,A.amount)).replace(/[^0-9.\-]/g,''))||0; };
  var amtOn=function(r){ var a=rowAmt(r); if(!a) return false;
    var c=a.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g,','), plain=a.toFixed(2);
    return T.indexOf(c)>=0 || T.indexOf(plain)>=0 || (a%1===0 && T.indexOf(c.slice(0,-3))>=0); };
  var opOn=function(r){ var w=String(cellVal_(X.vals[r],X.m,A.operator)).toUpperCase().split(/[^A-Z0-9]+/).filter(function(x){return x.length>=3;})[0]; return !!w && T.indexOf(w)>=0; };
  var linked=function(r,names){ return !!String(cellVal_(X.vals[r],X.m,names)).trim(); };
  var fileMd5=function(url){ var m=String(url||'').match(/[-\w]{25,}/); if(!m) return ''; try{ return md5Hex_(DriveApp.getFileById(m[0]).getBlob().getBytes()); }catch(e){ return ''; } };

  /* ---- shared: customer PO numbers on the PDF ---- */
  var poNums=[], mm, rxPo=/\b(EWSO?)\s*-?\s*PO\s*-?\s*(\d{3,6})\b/g;
  while((mm=rxPo.exec(T))){ var pn=mm[1]+'-PO-'+mm[2]; if(poNums.indexOf(pn)<0) poNums.push(pn); }
  var saysPO=/PURCHASE\s*ORDER/.test(K);
  var poNamed=/(^|[^A-Z])PO[\s_-]*EWSO?[\s_-]*PO[\s_-]*\d+|^PO[\s_-]+\d/i.test(att.getName());   // "PO_EWSO-PO-2940_0.pdf" — the customer's PO system names it
  var poFirst=saysPO && poNums.length && T.indexOf('PURCHASE ORDER')>=0 && (T.indexOf('INVOICE')<0 || T.indexOf('PURCHASE ORDER')<T.indexOf('INVOICE'));
  var isPoDoc=poNums.length && (poNamed || poFirst);                   // a PO that merely quotes our invoice/estimate # ("referenced estimate 50500") is a PO, not an invoice

  /* Safety net (2026.10.05-1): the PDF text didn't read as our invoice or a customer PO (phone scan, photo, logo-only
     page), but a CUSTOMER's email subject / file name names one of our tracker invoices. Never drop that silently:
     already signed → skip; otherwise → Needs review (Billing/Customer Replies). Before this, signed returns such as
     "Signed EWS-POR-00025 - 3 INV 51334" were logged as "neither a customer PO nor one of our invoices" and skipped. */
  var ctxGuess=function(){
    if(/@REVOLUTION-ES\.COM/.test(String(msg.getFrom()||'').toUpperCase())) return null;
    var head=(thSubj+' '+(msg.getSubject()||'')+' '+att.getName()).toUpperCase().replace(/\bEWSO?\s*-?\s*PO\s*-?\s*\d{3,6}\b/g,' ');
    var hits=[], m2, rx2=/\b(5[01]\d{3,4})\b/g; while((m2=rx2.exec(head))){ if(X.byInv[m2[1]]!=null && hits.indexOf(m2[1])<0) hits.push(m2[1]); }
    if(!hits.length) return null;
    if(hits.length>1) return {d:'review',why:'PDF text didn\'t read as our invoice; the email names several invoices ('+hits.join(', ')+') — open it'};
    var ci=hits[0], cr=X.byInv[ci];
    if(md5 && md5===fileMd5(cellVal_(X.vals[cr],X.m,A.invPdf))) return {d:'skip',why:'our unsigned invoice '+ci+' sent back'};
    if(x_(cellVal_(X.vals[cr],X.m,A.signed))==='Yes' || linked(cr,A.sgnPdf)) return {d:'skip',why:'email is about invoice '+ci+', which is already signed (PDF text didn\'t read as our invoice)'};
    return {d:'review',why:'email is about invoice '+ci+' but the PDF text didn\'t read as our invoice (scan / photo?) — open it; if it\'s the signed copy, Mark signed'};
  };

  /* ---- Signed invoice ---- */
  if(!isPoDoc && /INVOICE/.test(K) && /\b5[01]\d{3,4}\b/.test(T) && !(saysPO && poNums.length && !/REVOLUTION\s*ENERGY/.test(K))){   // our invoice (even with its PO stapled behind it) is judged as an invoice
    var invs=[], rxI=/\b(5[01]\d{3,4})\b/g; while((mm=rxI.exec(T))){ if(X.byInv[mm[1]]!=null && invs.indexOf(mm[1])<0) invs.push(mm[1]); }
    if(!invs.length){ var any=T.match(/\b5[01]\d{3,4}\b/);
      return /REVOLUTION\s*ENERGY/.test(K)&&any ? {d:'review',why:'Revolution invoice '+any[0]+' is not on the tracker'} : (ctxGuess()||{d:'skip',why:'an invoice, but no tracker invoice # on it or in the email subject / file name'}); }
    if(invs.length>1){ var lab=T.match(/INVOICE\s*(?:#|NO\.?|NUMBER)?\s*:?\s*(5[01]\d{3,4})\b/); invs=lab&&X.byInv[lab[1]]!=null?[lab[1]]:invs; }
    if(invs.length>1) return {d:'review',why:'several tracker invoice #s on the PDF ('+invs.join(', ')+')'};
    var inv=invs[0], r=X.byInv[inv];
    if(!/REVOLUTION\s*ENERGY/.test(K) && !(amtOn(r) && opOn(r))) return {d:'review',why:'invoice '+inv+' found, but no Revolution letterhead and amount + operator don\'t both match'};   // older template: logo is an image
    if(!amtOn(r) && !opOn(r)) return {d:'review',why:'invoice '+inv+': neither the amount nor the operator on the PDF matches the tracker'};
    if(md5 && md5===fileMd5(cellVal_(X.vals[r],X.m,A.invPdf))) return {d:'skip',why:'our unsigned invoice '+inv+' sent back'};
    if(linked(r,A.sgnPdf)){ if(fileMd5(cellVal_(X.vals[r],X.m,A.sgnPdf))===md5) return {d:'skip',why:'signed '+inv+' already linked'};
      return {d:'review',why:'invoice '+inv+' already has a signed PDF linked'}; }
    var ev=/\bSIGNED\b|\bSIGNATURE\b|\bAPPROVED\b|\bEXECUTED\b|\bSCAN|CAMSCANNER|\bIMG[_-]?\d/.test(ctx) ? 'email/file says signed'
         : /DOCUSIGN|ENVELOPE ID|ADOBE SIGN|SIGNED BY|E-?SIGNED|DIGITALLY SIGNED/.test(K) ? 'e-signature on the PDF'
         : /SIGN,?\s*DATE,?\s*(AND|&)\s*REPLY/.test(ctx) && !/@REVOLUTION-ES\.COM/.test(String(msg.getFrom()||'').toUpperCase()) ? 'customer replied to our sign-and-return request' : '';
    if(!ev) return {d:'review',why:'invoice '+inv+' verified, but nothing says it was signed (no signed/approved/scan wording, not a reply to our sign request)'};
    return {d:'file',action:'signed',rows:[r],inv:inv,why:'invoice '+inv+' ('+(amtOn(r)?'amount':'operator')+' matches; '+ev+')',
            flag:'Signed PDF received — confirm'};
  }
  /* ---- Customer PO ---- */
  if(/\bPO\s*REQUEST\b/.test(K) && !poNums.length) return {d:'skip',why:'our own PO Request'};
  if((saysPO||isPoDoc) && poNums.length){
    if(poNums.length>1) return {d:'review',why:'several PO numbers on the PDF ('+poNums.join(', ')+')'};
    var po=poNums[0], rows=[], how='';
    if(X.byCustPo[normId_(po)]){ rows=uniq(X.byCustPo[normId_(po)]); how='PO # already on the tracker'; }   // the PO # itself beats any POR # printed on it
    else { rows=porRows(T); how='PO Request # on the PO'; }
    if(!rows.length){ var hr=porRows(ctx);
      if(hr.length && hr.every(function(r){ return amtOn(r) && opOn(r); })){ rows=hr; how='email thread PO Request # + amount + operator match'; }
      else return {d:'review',why:po+' is not on the tracker and doesn\'t tie to a job (no PO Request # on it'+(hr.length?'; thread\'s job amount/operator don\'t match':'')+') — enter the PO # on the right row'}; }
    var r0=pickRow_(X,rows), curPo=String(cellVal_(X.vals[r0],X.m,A.po)).trim();
    if(curPo && normId_(curPo).replace(/\D/g,'')!==po.replace(/\D/g,'')) return {d:'review',why:po+' but the row already has PO '+curPo};
    if(rows.some(function(r){ return linked(r,A.poPdf); })){
      var have=rows.map(function(r){ return fileMd5(cellVal_(X.vals[r],X.m,A.poPdf)); });
      if(have.indexOf(md5)>=0) return {d:'skip',why:'this PO is already linked'};
      return {d:'review',why:po+' — the row already has an approved PO linked (newer revision?)'}; }
    var notes=[], uc=unitCode_(cellVal_(X.vals[r0],X.m,A.unit)), pu=/^EWSO/.test(po)?'765':'755';
    if(!amtOn(r0)) notes.push('amount not matched');
    if(uc && uc!==pu) notes.push(po.split('-')[0]+' is a '+pu+' PO, row is '+uc);
    return {d:'file',action:'custpo',rows:rows,po:po,why:how+(notes.length?'; '+notes.join('; '):''),
            flag:'Customer PO '+po+' received'+(notes.length?' ('+notes.join('; ')+')':'')+' — confirm'};
  }

  return ctxGuess()||{d:'skip',why:'not a customer PO or one of our invoices (checked the PDF, email subject and file name)'};
}

function md5Hex_(bytes){ return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5,bytes).map(function(b){ return ('0'+(b&255).toString(16)).slice(-2); }).join(''); }
function gmailLabel_(name){ return GmailApp.getUserLabelByName(name)||GmailApp.createLabel(name); }
function ensureInboxCols_(sh,hr){
  var need=[['po request pdf','PO Request PDF'],['invoice pdf','Invoice PDF'],['po assigned pdf','PO Assigned PDF'],['signed invoice pdf','Signed Invoice PDF'],['inbox','Inbox']];
  var hdrs=sh.getRange(hr+1,1,1,sh.getLastColumn()).getValues()[0].map(function(x){return String(x).trim().toLowerCase();});
  need.forEach(function(p){ if(hdrs.indexOf(p[0])<0){ sh.getRange(hr+1,sh.getLastColumn()+1).setValue(p[1]); } });
  return hdr_(sh.getRange(hr+1,1,1,sh.getLastColumn()).getValues()[0]);
}
function setCellByName_(sh,rowIdx,m,names,val){ var c=col_(m,names); if(c>=0 && val!==''&&val!=null) sh.getRange(rowIdx+1,c+1).setValue(val); }
function cellVal_(rowVals,m,names){ var c=col_(m,names); return c>=0?String(rowVals[c]==null?'':rowVals[c]):''; }
/* Inbox Log: A key (message id[#attachment]) · B filed as · C when · D from · E subject · F attachment · G decision · H reason · I md5 */
var INBOX_LOG_HDR=['Key','Filed as','When','From','Subject','Attachment','Decision','Reason','MD5'];
function inboxLogSheet_(ss){ var sh=ss.getSheetByName(INBOX.LOG_TAB)||ss.insertSheet(INBOX.LOG_TAB);
  if(String(sh.getRange(1,9).getValue())!=='MD5'){ sh.getRange(1,1,1,9).setValues([INBOX_LOG_HDR]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh; }
function inboxSeen_(ss){ var sh=ss.getSheetByName(INBOX.LOG_TAB), map={}; if(!sh||sh.getLastRow()<2) return map;
  sh.getRange(2,1,sh.getLastRow()-1,Math.max(9,Math.min(sh.getLastColumn(),9))).getValues().forEach(function(r){
    if(r[0] && !(String(r[0]).indexOf('#')<0 && !String(r[6]||'').trim())) map[String(r[0])]=1;   // entries from the old subject-only scanner (bare message id, no decision) get re-verified
    if(/^(an invoice, but not one of ours|not a customer PO or invoice|neither a customer PO nor one of our invoices|an invoice with no Revolution invoice # on it)$|nothing says it was signed — open it|is not on the tracker and doesn/.test(String(r[7])) ||   // last two: skipped before the 2026.10.05-1 subject/file-name safety net → look once more
       (/already has a signed PDF linked/.test(String(r[7])) && /(^|[^A-Z])PO[\s_-]*EWSO?[\s_-]*PO[\s_-]*\d+|^PO[\s_-]+\d/i.test(String(r[5]))))   // PO judged as an invoice before 2026.10.04-7, or a PO not yet on the tracker → look again
      { delete map[String(r[0])]; return; }   // judged before 6-digit invoice #s were recognised (2026-10-04) → look again
    if(r[8] && /^(filed|skipped)$/.test(String(r[6]))) map['md5:'+r[8]]=1; });   // same PDF in another email → don't redo it
  return map; }
function inboxLog_(ss,rows){ if(!rows.length) return; var sh=inboxLogSheet_(ss);
  sh.getRange(sh.getLastRow()+1,1,rows.length,9).setValues(rows);
  rows.forEach(function(r,i){ if(r[6]==='needs review') sh.getRange(sh.getLastRow()-rows.length+1+i,1,1,9).setBackground('#FFF4E0');
    else if(r[6]==='filed') sh.getRange(sh.getLastRow()-rows.length+1+i,1,1,9).setBackground('#E6F4EA'); }); }

/* Pull the invoice # out of a filename, ANCHORED on the word "Invoice"/"Inv" (or an explicit "EWS-#####")
   so a stray 5-digit number in the name (fleet #, customer PO #, a date, a $ amount) is never mistaken
   for the invoice number. Returns '' when the name carries no clearly-labelled invoice number. */
function invNumFromName_(name){
  var s=String(name||'');
  var m=s.match(/\bInv(?:oice)?\.?[\s_]*#?[\s_]*(?:EWS[-_\s]*)?(\d{4,6})(?!\d)/i);   // "Invoice 50494", "Inv #50494", "Invoice EWS-50494", "Invoice_500495"
  if(m) return m[1];
  m=s.match(/\bEWS[-\s]*(\d{4,6})\b/i);                                   // bare "EWS-50494" (POR #s never match: letters follow EWS-)
  return m?m[1]:'';
}
/* RE-RUNNABLE + AUTHORITATIVE: index the four EWS Billing folders (and their Year subfolders), match each
   PDF to a tracker row by the ID in its filename (Job ID scheme first — "<EWS-POR-#> - <step> <doc #> - …" —
   then the old names), and make each row's PDF columns EXACTLY reflect the
   files on Drive — it writes the matched link, and CLEARS a link that points at no matching file (so a
   stale/wrong link, e.g. a signed-invoice cell left pointing at another invoice, is removed). Pulls in
   files the system saved AND anything you filed by hand. Run it from the editor (Run ▸ linkDriveFiles)
   after adding PDFs. Matching: invoice folders need "Invoice <#####>" in the name (e.g. "Invoice 50494");
   PO folders need the PO Request # (EWS-POR-…) or the customer PO # (EWS-PO-…). It also flags duplicates
   (two files claiming the same row) so you can remove the extra copy. */
function linkDriveFiles(){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(WRITE_TAB);
  if(!sh) return 'Billing Tracker tab not found.';
  var hr=trackerHeaderRow_(sh.getRange(1,1,Math.min(sh.getLastRow(),15),sh.getLastColumn()).getValues()); if(hr<0) hr=0;
  var m=ensureInboxCols_(sh,hr);                                       // ensure the four PDF-link columns exist
  var vals=sh.getRange(1,1,sh.getLastRow(),sh.getLastColumn()).getValues();
  var iInv=col_(m,A.inv), iPoReq=col_(m,A.poReq), iPo=col_(m,A.po), byInv={}, byPoReq={}, byCustPo={}, byCustPoNum={};
  var norm_=function(s){ return String(s==null?'':s).toUpperCase().replace(/[^A-Z0-9]/g,''); };
  var digits_=function(s){ var d=String(s==null?'':s).match(/\d{4,6}/); return d?d[0]:''; };   // the invoice-# column holds a bare number
  for(var r=hr+1;r<vals.length;r++){
    var inv=digits_(iInv>=0?vals[r][iInv]:''); if(inv) byInv[inv]=r;          // key by digits so "EWS-50494" / "50494" both match
    var pr=porNorm_(iPoReq>=0?vals[r][iPoReq]:''); if(pr) (byPoReq[pr]=byPoReq[pr]||[]).push(r);   // one job can carry several invoices
    var cp=norm_(iPo>=0?vals[r][iPo]:'');                                     // customer PO # (e.g. EWSO-PO-2518)
    if(/^EWSO?PO\d+$/.test(cp)){ (byCustPo[cp]=byCustPo[cp]||[]).push(r);     // one customer PO can cover several invoices
      var cn=cp.replace(/^EWSO?PO/,''); (byCustPoNum[cn]=byCustPoNum[cn]||[]).push(r); }   // digits-only fallback: "EWSO-PO-4471" typed on a row vs "EWS-PO-4471" on the PO
  }
  // When two DIFFERENT files claim one row+column: the row's CURRENT link wins while that file is still on Drive
  // (authoritative pass below). Otherwise keep the plain scheme name: no "(…)" qualifier first (e.g. "EWSO-PO-1867 - … - 765.pdf"
  // beats "… - 765 (Change Order 1 - closed to 0.00).pdf"), then the NEWEST copy (Drive created time), then the shorter, then A→Z.
  // Before 2026-10-16 the newest rule was missing, so A→Z picked the OLDEST date and swapped POR-32/35/37/38 to stale PO Requests.
  var better_=function(a,b){ var q1=/\(/.test(a.name)?1:0, q2=/\(/.test(b.name)?1:0; if(q1!==q2) return q1<q2;
    if(a.created!==b.created) return a.created>b.created;
    if(a.name.length!==b.name.length) return a.name.length<b.name.length; return a.name.localeCompare(b.name)<0; };
  var idOf_=function(u){ var m=String(u||'').match(/\/d\/([A-Za-z0-9_-]{20,})/)||String(u||'').match(/[?&]id=([A-Za-z0-9_-]{20,})/); return m?m[1]:''; };
  var root=DriveApp.getFolderById(DRIVE_ROOT), scanned=0, unmatched=[], dups=[], renamed=0;
  // Classify each PDF by its FILENAME (independent of folder layout); the four PDF columns are always managed.
  var COL={ inv:col_(m,A.invPdf), sgn:col_(m,A.sgnPdf), req:col_(m,A.poReqPdf), po:col_(m,A.poPdf) };
  var desired={}, managed={};
  ['inv','sgn','req','po'].forEach(function(k){ if(COL[k]>=0){ desired[COL[k]]={}; managed[k]=COL[k]; } });
  eachPdf_(root,function(file){                                              // eachPdf_ skips _-prefixed folders (_Trash / _Needs Review)
    scanned++; var name=file.getName(), col=-1, rows=[], ps=parseScheme_(name);
    if(ps){                                                                  // NEW scheme: <Job ID> - <Step> <Doc #> - <date> - …
      var jr=ps.job?(byPoReq[porNorm_(ps.job)]||[]):[];
      if(ps.step===1){ col=COL.req; rows=jr; }
      else if(ps.step===2){ col=COL.po; var cr=[]; var kc2=norm_(ps.ref);
        if(kc2){ cr=byCustPo[kc2]||byCustPoNum[kc2.replace(/^EWSO?PO/,'')]||[]; }
        rows=jr.concat(cr).filter(function(x,i,a){ return a.indexOf(x)===i; }); }
      else { col=(ps.step===3)?COL.inv:COL.sgn; var n3=digits_(ps.ref);
        if(n3 && byInv[n3]!=null) rows=[byInv[n3]]; else if(!n3 && jr.length===1) rows=jr; }
      if(!ps.ref && ps.step>1 && rows.length){                               // "… 2 PO PENDING …" → fill in the # once the row has it
        var fillCol=(ps.step===2)?iPo:iInv, fill=cleanName_(fillCol>=0?vals[rows[0]][fillCol]:'');
        if(fill){ var lbl=['','','PO','INV','SIGNED INV'][ps.step];
          var nn=name.replace(new RegExp('(^|\\s-\\s)'+ps.step+' '+lbl+' PENDING(?= - )','i'),'$1'+ps.step+' '+lbl+' '+fill);
          if(nn!==name){ try{ file.setName(nn); name=nn; renamed++; }catch(e){} } } }
    } else if(/^\s*SIGNED\b/i.test(name)){                                          // 4 · Signed Invoices
      col=COL.sgn; var n1=invNumFromName_(name); if(n1 && byInv[n1]!=null) rows=[byInv[n1]];
    } else if(/EWSO?-?POR/i.test(name)){                                     // 1 · PO Requests (POR before PO)
      col=COL.req; var k=porNorm_(name); if(k && byPoReq[k]) rows=byPoReq[k];
    } else if(/EWSO?-?PO(?!R)/i.test(name)){                                 // 2 · Customer POs — links every invoice on that PO
      col=COL.po; var mc=name.match(/EWSO?-?PO(?!R)-?\d+/i);
      if(mc){ var kc=norm_(mc[0]); if(byCustPo[kc]) rows=byCustPo[kc]; else { var kn=kc.replace(/^EWSO?PO/,''); if(byCustPoNum[kn]) rows=byCustPoNum[kn]; } }
    } else if(/\bInvoice\b/i.test(name)){                                    // 3 · Invoices
      col=COL.inv; var n2=invNumFromName_(name); if(n2 && byInv[n2]!=null) rows=[byInv[n2]];
    } else return;
    if(col<0) return;
    if(!rows.length){ if(unmatched.length<25) unmatched.push(name); return; }
    var me={url:file.getUrl(),name:name,id:file.getId(),created:file.getDateCreated().getTime()};
    rows.forEach(function(rowIdx){
      var slot=desired[col][rowIdx];
      if(!slot){ desired[col][rowIdx]={best:me,ids:[me.id],all:[me]}; return; }
      if(slot.ids.indexOf(me.id)>=0) return;                                // same file seen twice — ignore
      slot.ids.push(me.id); slot.all.push(me);                              // two DIFFERENT files claim one row+column
      if(better_(me,slot.best)) slot.best=me;
    });
  });
  // AUTHORITATIVE pass: for every data row × each of the four PDF columns, set the matched link or CLEAR a stale one.
  var linked=0, cleared=0;
  for(var rr=hr+1;rr<vals.length;rr++){
    for(var kk in managed){ var ci=managed[kk];
      var slot=desired[ci]&&desired[ci][rr], cur=String(vals[rr][ci]||''), want='';
      if(slot){ var pick=slot.best, curId=idOf_(cur);
        if(curId && slot.ids.indexOf(curId)>=0) pick=slot.all[slot.ids.indexOf(curId)];   // current link still on Drive → keep it
        want=pick.url;
        if(slot.all.length>1 && dups.length<25) dups.push('"'+pick.name+'"  · also · '+slot.all.filter(function(o){ return o!==pick; }).map(function(o){ return '"'+o.name+'"'; }).join(' · ')); }
      if(want){ if(cur!==want){ sh.getRange(rr+1,ci+1).setValue(want); vals[rr][ci]=want; linked++; } }
      else if(cur && /drive\.google\.com/i.test(cur)){ sh.getRange(rr+1,ci+1).setValue(''); vals[rr][ci]=''; cleared++; }
    }
  }
  var msg='Linked/updated '+linked+' link(s), cleared '+cleared+' stale link(s), from '+scanned+' PDF(s).'+(renamed?(' Filled in '+renamed+' "PENDING" file name(s).'):'');
  if(dups.length) msg+='\n\nDuplicate files — kept one, remove the extra:\n • '+dups.join('\n • ');
  if(unmatched.length) msg+='\n\nNo tracker match (check the ID in the filename):\n • '+unmatched.join('\n • ');
  return msg;
}
/* walk a folder + its immediate (Year) subfolders, calling cb for each PDF */
function eachPdf_(folder,cb){
  var f=folder.getFilesByType(MimeType.PDF); while(f.hasNext()) cb(f.next());
  var subs=folder.getFolders();                                                    // recurse Year → unit → stage → any depth,
  while(subs.hasNext()){ var sf=subs.next(), sn=String(sf.getName());
    if(sn.charAt(0)!=='_' && sn!==DRIVE_INBOX) eachPdf_(sf,cb); }                 // skipping _Trash / _Needs Review / 0 · Inbox (not filed yet)
}

/*************************************************************************************************
 * JOB-ID FILING (2026-09-23) — "0 · Inbox" drop zone + one-time rename to the Job ID scheme.
 *
 *   EWS Billing / 0 · Inbox — anyone can drop a PDF here with ANY name. processDriveInbox reads the
 *   file name (and, if the Drive API service is on, the PDF's text) to find the job, renames it to
 *   the scheme, moves it to <unit> / <stage>, links it on the tracker row and flags the row
 *   "… received — confirm". Like the Gmail auto-file it NEVER flips PO / Signed by itself.
 *   Rules: an invoice # that matches the tracker → 4 · Signed Invoice (the platform files our own
 *   invoices, so anything a person drops with an invoice # is the signed copy); otherwise a PO Request #
 *   or a customer PO # on the tracker → 2 · Customer PO. Words in the name override ("signed", "PO
 *   request", "purchase order"). Files it can't place stay in the Inbox with a note in their description.
 *
 *   Run ▸ driveInboxPreview   → shows what it WOULD do, changes nothing.
 *   Run ▸ processDriveInbox   → files for real.
 *   Run ▸ installDriveInbox   → runs every 15 min (also creates the 0 · Inbox folder).
 *   Run ▸ removeDriveInbox    → stop it.
 *   Reading scanned/other PDFs' text needs Services ▸ + ▸ Drive API (optional; names alone work without it).
 *
 *   ONE-TIME: Run ▸ renameToJobIdPreview, then Run ▸ renameToJobId, then Run ▸ linkDriveFiles.
 *************************************************************************************************/
var DRIVE_INBOX='0 · Inbox';

/* Everything the filing code needs from the Billing Tracker tab, indexed once. */
function trackerIndex_(tab){
  var ss=SpreadsheetApp.openById(BOOK_ID), sh=ss.getSheetByName(tab||WRITE_TAB); if(!sh) return null;
  var hr=trackerHeaderRow_(sh.getRange(1,1,Math.min(sh.getLastRow(),15),sh.getLastColumn()).getValues()); if(hr<0) hr=0;
  var m=(!tab||tab===WRITE_TAB)?ensureInboxCols_(sh,hr):hdr_(sh.getRange(hr+1,1,1,sh.getLastColumn()).getValues()[0]), rng=sh.getRange(1,1,sh.getLastRow(),sh.getLastColumn());
  var vals=rng.getValues(), disp=rng.getDisplayValues();
  var X={ss:ss,sh:sh,hr:hr,m:m,vals:vals,disp:disp,byInv:{},byPoReq:{},byCustPo:{},custPoKeys:[]};
  var iInv=col_(m,A.inv), iPr=col_(m,A.poReq), iPo=col_(m,A.po), iSt=col_(m,A.status);
  for(var r=hr+1;r<vals.length;r++){
    if(iSt>=0 && isVoid_(vals[r][iSt])) continue;                                         // M3: auto-file / AP / sweeps ignore Void rows
    var inv=(String(iInv>=0?vals[r][iInv]:'').match(/\d{4,6}/)||[''])[0]; if(inv) X.byInv[inv]=r;
    var pr=porNorm_(iPr>=0?vals[r][iPr]:''); if(pr) (X.byPoReq[pr]=X.byPoReq[pr]||[]).push(r);
    var cp=normId_(iPo>=0?vals[r][iPo]:''); if(cp.length>=4){ if(!X.byCustPo[cp]){ X.byCustPo[cp]=[]; X.custPoKeys.push(cp); } X.byCustPo[cp].push(r); }
  }
  return X;
}
function normId_(s){ return String(s==null?'':s).toUpperCase().replace(/[^A-Z0-9]/g,''); }
function porNorm_(s){ var m=String(s==null?'':s).match(/EWSO?\s*-?\s*POR\s*-?\s*(?:([A-Z]{2})\s*-?\s*)?(\d+)/i); return m?('EWSPOR'+(m[1]?m[1].toUpperCase():'')+Number(m[2])):''; }  // EWS-POR-00022 ≡ EWS-POR-000022 ≡ EWSO-POR-22; OP/ES series kept apart (EWS-POR-OP-00016)
/* Several rows share a PO Request # (reused # or a job split across invoices) → name the file from the NEWEST one:
   latest Invoice Date, then the lowest row on the sheet (rows are appended). Stops an old row's operator/location
   (e.g. a Jan CNX Leto invoice) being stamped onto a new PO Request. */
function pickRow_(X,rows){
  if(!rows||rows.length<2) return rows&&rows[0];
  var best=rows[0], bk='';
  rows.forEach(function(r){ var k=(dispToIso_(cellVal_(X.disp[r],X.m,A.date))||'0000-00-00')+'|'+('000000'+r).slice(-6);
    if(k>bk){ bk=k; best=r; } });
  return best;
}
/* Row → the fields the file name is built from. */
function rowFields_(X,r,extra){
  var v=X.vals[r], d=X.disp[r], o={ operator:cellVal_(v,X.m,A.operator), location:cellVal_(v,X.m,A.location), disc:cellVal_(v,X.m,A.disc),
    unit:cellVal_(v,X.m,A.unit), inv:cellVal_(v,X.m,A.inv), po:cellVal_(v,X.m,A.po), poReq:cellVal_(v,X.m,A.poReq),
    invDate:dispToIso_(cellVal_(d,X.m,A.date)), start:isoDay_(parsePack_(cellVal_(v,X.m,A.lines)).start) };
  for(var k in (extra||{})) o[k]=extra[k];
  return o;
}
/* Text of a PDF via Drive OCR (needs the Drive API advanced service; '' if it's off or fails). */
function pdfText_(file){ return pdfTextBlob_(file.getBlob()); }
function pdfTextBlob_(blob){
  if(typeof Drive==='undefined') return '';
  var id='';
  try{
    if(Drive.Files.create){ id=Drive.Files.create({name:'_ocr_tmp',mimeType:MimeType.GOOGLE_DOCS},blob,{ocrLanguage:'en'}).id; }   // Drive API v3
    else { id=Drive.Files.insert({title:'_ocr_tmp',mimeType:MimeType.GOOGLE_DOCS},blob,{ocr:true,ocrLanguage:'en'}).id; }        // v2
    return DocumentApp.openById(id).getBody().getText();
  }catch(e){ return ''; }
  finally{ if(id){ try{ DriveApp.getFileById(id).setTrashed(true); }catch(e){} } }
}
/* Link a filed PDF on its row(s) + flag for confirm (same columns the Gmail auto-file uses). */
function linkFiled_(X,rows,action,url,flag){
  var names=action==='signed'?A.sgnPdf:action==='custpo'?A.poPdf:action==='invoice'?A.invPdf:A.poReqPdf;
  rows.forEach(function(r){ setCellByName_(X.sh,r,X.m,names,url);
    if(flag===false) return;
    if(action==='signed') setCellByName_(X.sh,r,X.m,A.inbox,flag||'Signed PDF received — confirm');
    if(action==='custpo') setCellByName_(X.sh,r,X.m,A.inbox,flag||'Customer PO received — confirm'); });
}
function uniqueName_(folder,fname){
  if(!folder.getFilesByName(fname).hasNext()) return fname;
  for(var i=2;i<50;i++){ var n=fname.replace(/\.pdf$/i,' ('+i+').pdf'); if(!folder.getFilesByName(n).hasNext()) return n; }
  return fname;
}

function driveInboxPreview(){ var r=processDriveInbox_(true); Logger.log(r); return r; }
function processDriveInbox(){ return withJobLock_('processDriveInbox', function(){ var r=processDriveInbox_(false); Logger.log(r); return r; }); }
function installDriveInbox(){
  removeDriveInbox(); folderChild_(DriveApp.getFolderById(DRIVE_ROOT),DRIVE_INBOX);
  ScriptApp.newTrigger('processDriveInbox').timeBased().everyMinutes(15).create();
  return 'Drive inbox installed — "EWS Billing / '+DRIVE_INBOX+'" is checked every 15 min.'+(typeof Drive==='undefined'?'\n(Tip: add Services ▸ Drive API so it can read PDFs that have no useful name.)':'');
}
function removeDriveInbox(){ var n=0; ScriptApp.getProjectTriggers().forEach(function(t){ if(t.getHandlerFunction()==='processDriveInbox'){ ScriptApp.deleteTrigger(t); n++; } }); return 'Removed '+n+' Drive-inbox trigger(s).'; }

function processDriveInbox_(preview){
  var root=DriveApp.getFolderById(DRIVE_ROOT), it=root.getFoldersByName(DRIVE_INBOX);
  if(!it.hasNext()) return 'No "'+DRIVE_INBOX+'" folder yet — run installDriveInbox.';
  var inbox=it.next(), files=inbox.getFilesByType(MimeType.PDF), X=null, done=[], stuck=[];
  while(files.hasNext()){
    var f=files.next(), name=f.getName();
    if(!X){ X=trackerIndex_(); if(!X) return 'Billing Tracker tab not found.'; }
    var res=classifyInboxPdf_(X,f,name);
    if(!res.rows.length){ stuck.push(name+'  ('+res.why+')');
      if(!preview){ try{ f.setDescription('Not filed: '+res.why+'. Rename it with the PO Request # or invoice #, or file it by hand.'); }catch(e){} }
      continue; }
    var chk=inboxContentCheck_(X,f,res);                                        // open the PDF before trusting the name
    if(chk.dup){ done.push(name+'  →  _Trash - Review   ['+chk.dup+']');
      if(!preview){ f.moveTo(folderChild_(root,'_Trash - Review')); try{ f.setDescription('Moved from '+DRIVE_INBOX+': '+chk.dup); }catch(e){} }
      continue; }
    if(chk.hold){ stuck.push(name+'  ('+chk.hold+')'); if(!preview){ try{ f.setDescription('Not filed: '+chk.hold); }catch(e){} } continue; }
    if(chk.action){ res.action=chk.action; res.why+='; '+chk.why; }
    var p=rowFields_(X,pickRow_(X,res.rows),{date:isoDay_(f.getDateCreated())});
    if(res.action==='signed') p.inv=res.inv||p.inv;
    if(res.action==='custpo' && res.po) p.po=res.po;
    var fname=pdfFileName_(p,res.action), uf=unitFolder_(p.unit);
    var where=uf?(uf+' / '+stageFolder_(res.action)):'EWS Billing (unit unknown)';
    if(preview){ done.push(name+'  →  '+where+' / '+fname+'   ['+res.why+']'); continue; }
    var folder=billingFolder_(root,p,res.action); fname=uniqueName_(folder,fname);
    f.setName(fname); f.moveTo(folder); try{ f.setDescription(''); }catch(e){}
    linkFiled_(X,res.rows,res.action,f.getUrl());
    done.push(name+'  →  '+where+' / '+fname);
  }
  if(!preview && done.length) bustCache_();
  var out=(preview?'WOULD file ':'Filed ')+done.length+' PDF(s)'+(done.length?':\n • '+done.join('\n • '):'.');
  if(stuck.length) out+='\n\nLeft in '+DRIVE_INBOX+' (no job match):\n • '+stuck.join('\n • ');
  return out+(preview?'\n\n(preview only — nothing changed)':'');
}
/* Content check for a dropped PDF (2026-10-04): the name alone once filed a copy of our own PO Request as the
   customer's Approved PO (EWS-POR-000037). → {dup:reason} same bytes as a document already linked on the row,
   {hold:reason} leave it in the Inbox, {action,why} re-classified from the text, or {} to file as named. */
function inboxContentCheck_(X,f,res){
  var md5=''; try{ md5=md5Hex_(f.getBlob().getBytes()); }catch(e){}
  var same=function(names){ return md5 && res.rows.some(function(r){ return md5OfUrl_(cellVal_(X.vals[r],X.m,names))===md5; }); };
  if(res.action==='custpo' || res.action==='po'){
    var K=String(pdfText_(f)||'').toUpperCase().replace(/\s+/g,' ').replace(/0/g,'O');
    var T=K.replace(/O/g,'0'), hasPo=/\bEWS0?\s*-?\s*P0\s*-?\s*\d{3,6}\b/.test(T);
    if(res.action==='custpo' && /\bPO\s*REQUEST\b/.test(K) && !hasPo){ res.action='po'; var re={action:'po',why:'PDF is our PO Request, not a customer PO'}; }
    if(res.action==='po'){
      if(same(A.poReqPdf)) return {dup:'identical to the PO Request already filed'};
      if(res.rows.some(function(r){ return !!cellVal_(X.vals[r],X.m,A.poReqPdf).trim(); })) return {hold:'a PO Request copy, and the row already has a PO Request PDF'};
      return re||{};
    }
    if(same(A.poPdf)) return {dup:'identical to the approved PO already filed'};
    return {};
  }
  if(res.action==='signed'){
    if(same(A.invPdf)) return {dup:'identical to our unsigned invoice — not a signed copy'};
    if(same(A.sgnPdf)) return {dup:'identical to the signed invoice already filed'};
  }
  return {};
}
function md5OfUrl_(url){ var m=String(url||'').match(/[-\w]{25,}/); if(!m) return ''; try{ return md5Hex_(DriveApp.getFileById(m[0]).getBlob().getBytes()); }catch(e){ return ''; } }
/* Decide job row(s) + step for one dropped PDF. Name first; PDF text only when the name isn't enough. */
function classifyInboxPdf_(X,f,name){
  var ps=parseScheme_(name);
  function find(text){
    var o={por:[],inv:[],cp:[]}, s=String(text||''), mm, rx=/EWSO?\s*-?\s*POR\s*-?\s*(?:[A-Z]{2}\s*-?\s*)?\d+/gi;
    while((mm=rx.exec(s))){ var k=porNorm_(mm[0]); if(X.byPoReq[k]) o.por=o.por.concat(X.byPoReq[k]); }
    var rxi=/(?:^|[^0-9])(5[01]\d{3,4})(?![0-9])/g; /* not \b: "Invoice_500495" has no word break before the 5 (sat in 0 · Inbox 9/29–10/16) */ while((mm=rxi.exec(s))){ if(X.byInv[mm[1]]!=null && o.inv.indexOf(mm[1])<0) o.inv.push(mm[1]); }
    var ns=normId_(s); X.custPoKeys.forEach(function(k){ if(k.length>=5 && ns.indexOf(k)>=0) o.cp.push(k); });
    return o;
  }
  var hint = ps ? ps.action
           : /sign/i.test(name) ? 'signed'
           : /po[\s_-]*req/i.test(name) ? 'po'                               // only an explicit "PO Request" (also "PO_Request_EWS-POR-…", the email/download name) — a bare POR # on a dropped file is usually the customer's PO
           : /invoice|\binv\b/i.test(name) ? 'signed'
           : /purchase\s*order|\bP\.?O\.?\b/i.test(name) ? 'custpo' : '';
  var hit=find(name), why='name';
  if(!hit.por.length && !hit.inv.length && !hit.cp.length){ hit=find(pdfText_(f)); why='PDF text'; }
  if(ps && ps.job){ var jk=porNorm_(ps.job); if(X.byPoReq[jk]) hit.por=X.byPoReq[jk].concat(hit.por); }
  var uniq=function(a){ return a.filter(function(x,i){ return a.indexOf(x)===i; }); };
  var action=hint || (hit.inv.length===1 ? 'signed' : (hit.por.length||hit.cp.length) ? 'custpo' : '');
  if(action==='signed' || action==='invoice'){
    if(hit.inv.length===1) return {action:action, rows:[X.byInv[hit.inv[0]]], inv:hit.inv[0], why:why+': invoice '+hit.inv[0]};
    var jr=uniq(hit.por); if(jr.length===1) return {action:action, rows:jr, why:why+': job'};
    return {action:action, rows:[], why:hit.inv.length>1?'several invoice #s found':'no invoice # on the tracker found'};
  }
  if(action==='custpo' || action==='po'){
    var rows=uniq(hit.por), po='';
    if(!rows.length && hit.cp.length){ rows=uniq(X.byCustPo[hit.cp[0]]); po=cellVal_(X.vals[rows[0]],X.m,A.po); }
    if(rows.length) return {action:action, rows:rows, po:po, why:why+(hit.por.length?': PO Request #':': customer PO #')};
    return {action:action, rows:[], why:'no PO Request # or customer PO # on the tracker found'};
  }
  return {action:'', rows:[], why:'no PO Request #, invoice # or customer PO # found'};
}

/* ONE-TIME: rename every PDF under EWS Billing/<unit>/<stage> to the Job ID scheme (and move any file sitting in
   the wrong unit/stage folder to the right one). Names come from the tracker row (Billing Tracker, then Prior Years).
   Jobs from before PO Requests existed get the same format without the Job ID prefix ("3 INV 50406 - 2025-01-08 - …").
   Dates: invoices + signed copies → invoice date; PO Request / customer PO → job start date, else invoice date,
   else the file's created date. Also re-dates files the first run stamped with the 2026-09-22 Drive-cleanup date.
   Nothing is deleted. Run ▸ renameToJobIdPreview first, then Run ▸ renameToJobId, then linkDriveFiles. */
function renameToJobIdPreview(){ var r=renameToJobId_(true); Logger.log(r); return r; }
function renameToJobId(){ var r=renameToJobId_(false); Logger.log(r); return r; }
var CLEANUP_DAY_='2026-09-22';                                        // created-date of every file after the Drive re-org
function renameToJobId_(preview){
  var X=trackerIndex_(); if(!X) return 'Billing Tracker tab not found.';
  var XP=null; try{ XP=trackerIndex_(TRK_TABS[1]); }catch(e){}
  var root=DriveApp.getFolderById(DRIVE_ROOT), T0=Date.now(), done=[], skip=[], moved=0, n=0, timedOut=false, planned={}, report=[];
  eachPdf_(root,function(f){
    if(timedOut) return; if(Date.now()-T0>300000){ timedOut=true; return; }   // stay under the 6-min limit; re-run to continue
    var name=f.getName(), ps=parseScheme_(name), c=null, src=X;
    if(ps){ if(ps.date!==CLEANUP_DAY_) return;                        // already on the new scheme with a real date
      c=schemeClassify_(X,ps); if(!c.rows.length && XP){ c=schemeClassify_(XP,ps); src=XP; } }
    else { c=legacyClassify_(X,name); if((!c||!c.rows.length) && XP){ var cp=legacyClassify_(XP,name); if(cp&&cp.rows.length){ c=cp; src=XP; } } }
    n++;
    if(!c || !c.rows.length){ skip.push(name+'  (no tracker match)'); report.push(['left as-is',name,'','','no tracker match']); return; }
    var p=rowFields_(src,pickRow_(src,c.rows),{});
    if(c.inv) p.inv=c.inv; if(c.po) p.po=c.po;
    if(!p.operator && !p.location && !p.disc){ var tl=oldTail_(name,ps);            // blank tracker row (e.g. a $0 placeholder) → keep what the old name said
      p.operator=tl[0]||''; p.location=tl[1]||''; p.disc=tl[2]||''; if(!p.unit) p.unit=tl[3]||''; }
    var fu=oldTail_(name,ps)[3], tu=unitCode_(p.unit), unitNote='';                // the unit on the file came from the PDF's Bill To —
    if(fu && fu!==tu){ unitNote='tracker says '+(tu||'no unit')+', PDF says '+fu+' — kept '+fu; p.unit=fu; }   // trust it over the tracker
    p.date=(c.action==='invoice'||c.action==='signed') ? (p.invDate||p.start) : (p.start||p.invDate);
    if(!p.date) p.date=isoDay_(f.getDateCreated());
    var fname=pdfFileName_(p,c.action); if(fname===name) return;
    var uf=unitFolder_(p.unit), cur=f.getParents().hasNext()?f.getParents().next():root;
    var dest=uf?billingFolder_(root,p,c.action):cur, key=dest.getId()+'/'+fname;
    if(planned[key] || dest.getFilesByName(fname).hasNext()){ fname=fname.replace(/\.pdf$/i,' (2).pdf'); key=dest.getId()+'/'+fname; }
    planned[key]=true;
    var mv=dest.getId()!==cur.getId();
    var why=[src===XP?'Prior Years row':'', p.poReq?'':'no PO Request (pre-POR job)', c.note||'', ps?'re-dated':'', unitNote].filter(Boolean).join('; ');
    done.push(name+'\n     → '+(mv?(uf+' / '+stageFolder_(c.action)+' / '):'')+fname+(why?'   ['+why+']':''));
    report.push([preview?'would rename':'renamed', name, fname, mv?(uf+' / '+stageFolder_(c.action)):'', why]);
    if(!preview){ f.setName(fname); if(mv){ f.moveTo(dest); moved++; } }
  });
  if(!preview && done.length) bustCache_();
  var out=(preview?'WOULD rename ':'Renamed ')+done.length+' of '+n+' PDF(s) checked'+(moved?(', moved '+moved+' to the right folder'):'')+(done.length?':\n • '+done.join('\n • '):'.');
  if(skip.length) out+='\n\nLeft as-is:\n • '+skip.join('\n • ');
  if(timedOut) out+='\n\n⏱ Stopped near the time limit — run it again to finish the rest.';
  if(timedOut) report.push(['⏱ stopped','Hit the time limit — run it again to finish the rest','','','']);
  try{ writeRenameLog_(X.ss,report,preview); out='Full list → "Drive Rename Log" tab ('+report.length+' rows).\n'+(preview?'PREVIEW — nothing changed. ':'')+
    done.length+' to rename, '+skip.length+' left as-is'+(timedOut?' (stopped at time limit — run again)':'')+'.\n\n'+out; }catch(e){}
  return out+(preview?'\n\n(preview only — nothing changed)':'');
}
/* The rename report doesn't fit the execution log — write it to a tab (replaced on every run). */
function writeRenameLog_(ss,rows,preview){
  var sh=ss.getSheetByName('Drive Rename Log')||ss.insertSheet('Drive Rename Log'); sh.clear();
  var hdr=[['Result','Current name','New name','Moved to','Note']];
  sh.getRange(1,1,1,5).setValues(hdr).setFontWeight('bold').setBackground('#111113').setFontColor('#ffffff'); sh.setFrozenRows(1);
  sh.getRange(1,7).setValue((preview?'PREVIEW':'RUN')+' · '+Utilities.formatDate(new Date(),sheetTz_(),'yyyy-MM-dd HH:mm')+' · code '+CODE_VERSION);
  if(rows.length){ sh.getRange(2,1,rows.length,5).setValues(rows);
    rows.forEach(function(r,i){ if(r[0]==='left as-is') sh.getRange(i+2,1,1,5).setBackground('#FDECEA');
      else if(/PDF says/.test(r[4])) sh.getRange(i+2,1,1,5).setBackground('#E8F0FE');
      else if(/pre-POR/.test(r[4])) sh.getRange(i+2,1,1,5).setBackground('#FFF4E0'); }); }
  sh.setColumnWidth(2,520); sh.setColumnWidth(3,560); sh.setColumnWidth(4,210); sh.setColumnWidth(5,300);
}
/* "Invoice 50503 - EQT - Porter North - Roustabout - 765.pdf" → [operator, location, work type, unit] */
function oldTail_(name,ps){
  var parts=String(name).replace(/\.pdf$/i,'').replace(/\s*\(\d+\)$/,'').split(' - ').map(function(x){ return x.trim(); });
  var start=ps?(ps.job?3:2):1; if(!ps && /^\s*SIGNED\b/i.test(name)) start=2;
  var t=parts.slice(start), unit=(t.length && /^(755|765)$/.test(t[t.length-1]))?t.pop():'';
  return [t[0]||'', t[1]||'', t.slice(2).join(' - '), unit];
}
/* New-scheme name → {action, rows, inv, po} against an index. */
function schemeClassify_(X,ps){
  var jr=ps.job?(X.byPoReq[porNorm_(ps.job)]||[]):[], rows=[], inv='', po='';
  if(ps.step===3||ps.step===4){ inv=(String(ps.ref).match(/\d{4,6}/)||[''])[0]; rows=(inv&&X.byInv[inv]!=null)?[X.byInv[inv]]:(jr.length===1?jr:[]); }
  else { rows=jr; if(ps.step===2){ po=ps.ref; if(!rows.length){ var k=normId_(ps.ref); if(X.byCustPo[k]) rows=X.byCustPo[k]; } } }
  return {action:ps.action, rows:rows, inv:inv, po:po};
}
/* Old-style name → {action, rows, inv, po}. Mirrors linkDriveFiles' old-name rules. */
function legacyClassify_(X,name){
  var mm, inv=invNumFromName_(name);
  if(/^\s*SIGNED\b/i.test(name)) return {action:'signed', rows:(inv&&X.byInv[inv]!=null)?[X.byInv[inv]]:[], inv:inv};
  if(/EWSO?-?POR/i.test(name)) return {action:'po', rows:X.byPoReq[porNorm_(name)]||[]};
  if((mm=name.match(/EWSO?-?PO(?!R)-?\d+/i))){
    var k=normId_(mm[0]), rows=X.byCustPo[k]||[];
    if(!rows.length){ var kn=k.replace(/^EWSO?PO/,''); X.custPoKeys.forEach(function(ck){ if(!rows.length && ck.replace(/^EWSO?PO/,'')===kn) rows=X.byCustPo[ck]; }); }
    var pors=rows.map(function(r){ return porNorm_(cellVal_(X.vals[r],X.m,A.poReq)); }).filter(function(x,i,a){ return x && a.indexOf(x)===i; });
    return {action:'custpo', rows:rows, po:mm[0], note:pors.length>1?('PO covers '+pors.length+' jobs — filed under the first'):''};
  }
  if(/\bInvoice\b/i.test(name)) return {action:'invoice', rows:(inv&&X.byInv[inv]!=null)?[X.byInv[inv]]:[], inv:inv};
  return null;
}
