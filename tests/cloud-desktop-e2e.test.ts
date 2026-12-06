import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../desktop/database/store';
import {SupabaseRestClient} from '../desktop/sync/client';
import {createCloudSync} from '../desktop/sync/engine';
import {checkout} from '../src/application/engine';
import {invokeCloudPos} from '../api/_lib/cloud-pos';

function createInMemorySupabaseFetch(){
 let meta:any[]=[];
 let orders:any[]=[];
 let jobs:any[]=[];
 let users:any[]=[];
 let expenses:any[]=[];
 let audit:any[]=[];

 const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
 const empty=(status=204)=>new Response(null,{status});

 return async(input:RequestInfo|URL,init:RequestInit={}):Promise<Response>=>{
  const url=new URL(typeof input==='string'?input:input.toString());
  const table=url.pathname.split('/').pop()||'';
  const method=(init.method||'GET').toUpperCase();
  const body=init.body?JSON.parse(String(init.body)):undefined;
  const prefer=String((init.headers as Record<string,string>|undefined)?.Prefer||'');

  if(table==='pos_meta'){
   if(method==='GET'){
    const idEq=url.searchParams.get('id')?.replace('eq.','');
    return json(idEq?meta.filter(m=>m.id===idEq):meta);
   }
   if(method==='POST'){
    const rows=Array.isArray(body)?body:[body];
    const map=new Map(meta.map(m=>[m.id,m]));
    for(const r of rows)map.set(r.id,{id:r.id,payload:r.payload,revision:r.revision,updated_at:r.updated_at});
    meta=[...map.values()];
    return prefer.includes('return=representation')?json(rows.map(r=>map.get(r.id))):empty();
   }
   if(method==='PATCH'){
    const idEq=url.searchParams.get('id')?.replace('eq.','');
    const revEq=url.searchParams.get('revision')?.replace('eq.','');
    const matched=meta.filter(m=>(!idEq||m.id===idEq)&&(!revEq||String(m.revision)===revEq));
    if(!matched.length)return json([]);
    const updated={...matched[0],...body};
    meta=meta.map(m=>m.id===updated.id?updated:m);
    return json([updated]);
   }
  }

  if(table==='pos_orders'){
   if(method==='GET'){
    let rows=[...orders];
    const idIn=url.searchParams.get('id');
    if(idIn?.startsWith('in.(')){
     const ids=idIn.slice(4,-1).split(',').map(s=>s.replaceAll('"',''));
     rows=rows.filter(r=>ids.includes(r.id));
    }
    return json(rows);
   }
   if(method==='POST'){
    const rows=Array.isArray(body)?body:[body];
    const map=new Map(orders.map(o=>[o.id,o]));
    for(const r of rows)map.set(r.id,r);
    orders=[...map.values()];
    return empty();
   }
   if(method==='DELETE'){
    const idIn=url.searchParams.get('id');
    if(idIn?.startsWith('in.(')){
     const ids=idIn.slice(4,-1).split(',').map(s=>s.replaceAll('"',''));
     orders=orders.filter(o=>!ids.includes(o.id));
    }
    return empty();
   }
  }

  if(table==='pos_print_jobs'){
   if(method==='GET'){
    let rows=[...jobs];
    const stateEq=url.searchParams.get('state');
    if(stateEq?.startsWith('eq.'))rows=rows.filter(j=>j.state===stateEq.slice(3));
    return json(rows);
   }
   if(method==='POST'){
    const rows=Array.isArray(body)?body:[body];
    const map=new Map(jobs.map(j=>[j.id,j]));
    for(const r of rows)map.set(r.id,r);
    jobs=[...map.values()];
    return empty();
   }
   if(method==='DELETE'){
    const idIn=url.searchParams.get('id');
    if(idIn?.startsWith('in.(')){
     const ids=idIn.slice(4,-1).split(',').map(s=>s.replaceAll('"',''));
     jobs=jobs.filter(j=>!ids.includes(j.id));
    }
    return empty();
   }
  }

  if(table==='pos_expenses'){
   if(method==='GET')return json(expenses);
   if(method==='POST'){
    const rows=Array.isArray(body)?body:[body];
    const map=new Map(expenses.map(e=>[e.id,e]));
    for(const r of rows)map.set(r.id,r);
    expenses=[...map.values()];
    return empty();
   }
   if(method==='DELETE'){
    const idEq=url.searchParams.get('id');
    if(idEq?.startsWith('eq.'))expenses=expenses.filter(e=>e.id!==idEq.slice(3));
    return empty();
   }
  }

  if(table==='pos_users'){
   if(method==='GET')return json(users);
   if(method==='POST'){
    const rows=Array.isArray(body)?body:[body];
    const map=new Map(users.map(u=>[u.username,u]));
    for(const r of rows)map.set(r.username,r);
    users=[...map.values()];
    return empty();
   }
  }

  if(table==='pos_audit'){
   if(method==='GET')return json(audit);
   if(method==='POST'){
    const rows=Array.isArray(body)?body:[body];
    const map=new Map(audit.map(a=>[a.fingerprint,a]));
    for(const r of rows)map.set(r.fingerprint,r);
    audit=[...map.values()];
    return empty();
   }
  }

  return json({error:`Unhandled mock route ${method} ${table}`},404);
 };
}

describe('full-loop Desktop SQLite <-> Cloud Web two-way sync and web printing',()=>{
 const prevUrl=process.env.POS_SUPABASE_URL;
 const prevKey=process.env.POS_SUPABASE_SERVICE_KEY;
 const prevShop=process.env.POS_SUPABASE_SHOP_ID;
 const prevFetch=globalThis.fetch;

 beforeEach(()=>{
  process.env.POS_SUPABASE_URL='https://mock-cloud.supabase.co';
  process.env.POS_SUPABASE_SERVICE_KEY='mock-service-role-key';
  process.env.POS_SUPABASE_SHOP_ID='default';
 });

 afterEach(()=>{
  globalThis.fetch=prevFetch;
  if(prevUrl===undefined)delete process.env.POS_SUPABASE_URL;else process.env.POS_SUPABASE_URL=prevUrl;
  if(prevKey===undefined)delete process.env.POS_SUPABASE_SERVICE_KEY;else process.env.POS_SUPABASE_SERVICE_KEY=prevKey;
  if(prevShop===undefined)delete process.env.POS_SUPABASE_SHOP_ID;else process.env.POS_SUPABASE_SHOP_ID=prevShop;
 });

 it('reflects Desktop changes on Cloud Web, Cloud Web changes on Desktop, and dispatches Web prints on Desktop',async()=>{
  const mockFetch=createInMemorySupabaseFetch();
  globalThis.fetch=mockFetch as typeof fetch;

  const dir=mkdtempSync(join(tmpdir(),'cw-full-loop-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  const queuedForPrinter:string[]=[];

  try{
   store=new Store(join(dir,'restaurant.sqlite'));
   store.addUser('subair','subair@12345','admin');
   const actor=store.login('subair','subair@12345');
   store.transaction(s=>{s.settings.counter='TVS RP 3230';});

   const cfg={url:'https://mock-cloud.supabase.co',serviceKey:'mock-service-role-key',shopId:'default'};
   const testPrintCalls:string[]=[];
   sync=createCloudSync(store,cfg,new SupabaseRestClient(cfg,mockFetch),{
    onQueuedJobs:ids=>queuedForPrinter.push(...ids),
    getDesktopStatus:async()=>({hostname:'DESKTOP-SLM39BG',printers:['TVS-E RP 3230','Microsoft Print to PDF'],lastSeen:new Date().toISOString(),appVersion:'1.5.3'}),
    onTestPrint:async req=>{testPrintCalls.push(`${req.kind}:${req.printer}`);return {ok:true,detail:`Printed on ${req.printer}`};}
   });
   store.onCommitted=()=>sync!.notifyLocalChange();
   await sync.pushPresence();

   // 1. Desktop creates an order -> must reflect on Cloud Web
   const desktopOrder=store.transaction(s=>checkout(s,actor,{
    key:crypto.randomUUID(),
    lines:[{id:'cw-plain-naan',qty:2,notes:''}],
    discount:0,
    type:'Takeaway',
    token:'01',
    payment:'Cash',
    tendered:10000
   },false));
   await sync.flushNow();

   const webState1=(await invokeCloudPos('state',[],actor)).result as any;
   expect(webState1.orders.some((o:any)=>o.id===desktopOrder.id)).toBe(true);

   // 2. Cloud Web creates a new order + expense -> must reflect on Desktop & trigger Desktop print queue
   const webOrder=(await invokeCloudPos('checkout',[{
    key:crypto.randomUUID(),
    lines:[{id:'cw-butter-naan',qty:1,notes:'Less butter'}],
    discount:0,
    type:'Takeaway',
    token:'02',
    payment:'UPI',
    tendered:5000
   }],actor)).result as any;

   await invokeCloudPos('saveExpense',[{
    id:'web-exp-1',
    date:'2026-12-06',
    amount:15000,
    category:'Chicken',
    note:'Ordered from web'
   }],actor);

   await sync.pollPrintQueue();
   await sync.flushNow();

   const desktopAfterWeb=store.read();
   expect(desktopAfterWeb.orders.some(o=>o.id===webOrder.id)).toBe(true);
   expect(desktopAfterWeb.expenses.some(e=>e.id==='web-exp-1'&&e.amount===15000)).toBe(true);

   const webJobs=desktopAfterWeb.jobs.filter(j=>j.orderId===webOrder.id);
   expect(webJobs).toHaveLength(2);
   expect(webJobs.every(j=>j.printer==='TVS RP 3230')).toBe(true);
   expect(queuedForPrinter).toEqual(webJobs.map(j=>j.id));

   // 3. Desktop simulates printing job 1 (submitted) & job 2 (failed), pushes to Web -> Web retries job 2 -> Desktop re-queues it
   store.transaction(s=>{
    s.jobs.find(j=>j.id===webJobs[0].id)!.state='submitted';
    s.jobs.find(j=>j.id===webJobs[1].id)!.state='failed';
   });
   await sync.flushNow();

   const webState2=(await invokeCloudPos('state',[],actor)).result as any;
   expect(webState2.jobs.find((j:any)=>j.id===webJobs[0].id)?.state).toBe('submitted');
   expect(webState2.jobs.find((j:any)=>j.id===webJobs[1].id)?.state).toBe('failed');

   await invokeCloudPos('print',[webJobs[1].id],actor);
   await sync.pollPrintQueue();
   expect(store.read().jobs.find(j=>j.id===webJobs[1].id)?.state).toBe('queued');
   expect(queuedForPrinter).toContain(webJobs[1].id);

   // 4. Cloud Web sees synced Shop Desktop printers, can switch printer, and runs remote test print
   const webPrinters=(await invokeCloudPos('printers',[],actor)).result as string[];
   expect(webPrinters).toEqual(['TVS-E RP 3230','Microsoft Print to PDF']);

   await invokeCloudPos('saveSettings',[{...webState2.settings,shop:'The Chef Warriors',counter:'',kitchen:''}],actor);
   await sync.flushNow();
   expect(store.read().settings.counter).toBe('TVS RP 3230');

   await invokeCloudPos('saveSettings',[{...webState2.settings,shop:'The Chef Warriors',counter:'Microsoft Print to PDF',kitchen:''}],actor);
   await sync.flushNow();
   expect(store.read().settings.counter).toBe('Microsoft Print to PDF');

   const remoteTest=invokeCloudPos('testPrinter',['counter'],actor);
   await new Promise(resolve=>setTimeout(resolve,120));
   await sync.pollPrintQueue();
   const testResult=(await remoteTest).result as string;
   expect(testResult).toContain('Printed on Microsoft Print to PDF');
   expect(testPrintCalls).toEqual(['counter:Microsoft Print to PDF']);
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });
});
