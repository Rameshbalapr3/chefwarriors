import {describe,it,expect} from 'vitest';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../desktop/database/store';
import {checkout} from '../src/application/engine';
import {readSupabaseSyncConfig,writeSupabaseSyncConfig} from '../desktop/sync/config';
import {createCloudSync,createNoopCloudSync} from '../desktop/sync/engine';
import type {SupabaseRestClient} from '../desktop/sync/client';

describe('optional supabase sync',()=>{
 it('stays disabled without credentials so local POS is unchanged',()=>{
  const previous={url:process.env.POS_SUPABASE_URL,key:process.env.POS_SUPABASE_SERVICE_KEY};
  delete process.env.POS_SUPABASE_URL;delete process.env.POS_SUPABASE_SERVICE_KEY;
  expect(readSupabaseSyncConfig()).toBeNull();
  const sync=createNoopCloudSync();
  expect(sync.enabled).toBe(false);
  sync.notifyLocalChange();
  if(previous.url)process.env.POS_SUPABASE_URL=previous.url;else delete process.env.POS_SUPABASE_URL;
  if(previous.key)process.env.POS_SUPABASE_SERVICE_KEY=previous.key;else delete process.env.POS_SUPABASE_SERVICE_KEY;
 });

 it('reads optional userData supabase.json (including UTF-8 BOM) and writes clean config',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-cfg-'));
  try{
   writeFileSync(join(dir,'supabase.json'),'\uFEFF'+JSON.stringify({url:'https://example.supabase.co',serviceKey:'service-role-test-key',shopId:'shop-1'}));
   expect(readSupabaseSyncConfig(dir)).toEqual({url:'https://example.supabase.co',serviceKey:'service-role-test-key',shopId:'shop-1'});
   writeSupabaseSyncConfig(dir,{url:'https://next.supabase.co/',serviceKey:'service-role-next-key-1234',shopId:'default'});
   expect(readSupabaseSyncConfig(dir)).toEqual({url:'https://next.supabase.co',serviceKey:'service-role-next-key-1234',shopId:'default'});
  }finally{rmSync(dir,{recursive:true,force:true});}
 });

 function mockClient(overrides:Partial<SupabaseRestClient>={}){
  const calls:string[]=[];
  let orders:any[]=[],jobs:any[]=[],users:any[]=[],expenses:any[]=[],meta:any[]=[];
  const client={
   calls,
   async upsertMeta(payload:unknown,revision:number){calls.push('meta');meta=[{id:'default',payload,updated_at:new Date().toISOString(),revision}];},
   async upsertOrders(rows:any[]){calls.push(`orders:${rows.length}`);const map=new Map(orders.map(o=>[o.id,o]));for(const row of rows)map.set(row.id,row);orders=[...map.values()];},
   async upsertJobs(rows:any[]){calls.push(`jobs:${rows.length}`);const map=new Map(jobs.map(j=>[j.id,j]));for(const row of rows)map.set(row.id,row);jobs=[...map.values()];},
   async upsertUsers(rows:any[]){calls.push(`users:${rows.length}`);const map=new Map(users.map(u=>[u.username,u]));for(const row of rows)map.set(row.username,row);users=[...map.values()];},
   async upsertExpenses(rows:any[]){calls.push(`expenses:${rows.length}`);const map=new Map(expenses.map(e=>[e.id,e]));for(const row of rows)map.set(row.id,row);expenses=[...map.values()];},
   async upsertAudit(rows:unknown[]){calls.push(`audit:${(rows as unknown[]).length}`);},
   async deleteOrders(ids:string[]){calls.push(`deleteOrders:${ids.length}`);orders=orders.filter(o=>!ids.includes(o.id));},
   async deleteJobs(ids:string[]){calls.push(`deleteJobs:${ids.length}`);jobs=jobs.filter(j=>!ids.includes(j.id));},
   async deleteUsers(ids:string[]){calls.push(`deleteUsers:${ids.length}`);users=users.filter(u=>!ids.includes(u.username));},
   async deleteExpenses(ids:string[]){calls.push(`deleteExpenses:${ids.length}`);expenses=expenses.filter(e=>!ids.includes(e.id));},
   async getMeta(){return meta;},
   async listOrders(){return orders;},
   async listJobs(){return jobs;},
   async listQueuedJobs(){return jobs.filter(j=>j.state==='queued');},
   async listOrdersByIds(ids:string[]){return orders.filter(o=>ids.includes(o.id));},
   async listUsers(){return users;},
   async listExpenses(){return expenses;},
   ...overrides
  } as unknown as SupabaseRestClient & {calls:string[]};
  return client;
 }

 const sampleOrder=(id:string,reference:string,key:string)=>({
  id,reference,key,created:'2026-03-10T12:00:00.000Z',state:'paid' as const,type:'Takeaway' as const,token:'09',dailyToken:9,payment:'Cash' as const,tendered:12000,change:0,lines:[],
  totals:{subtotal:12000,discount:0,tax:0,rounding:0,total:12000},
  settings:{shop:'The Chef Warriors',address:'',phone:'',taxRate:0,rounding:'paise' as const,width:'80' as const,counter:'',kitchen:'',sharedPrinter:false}
 });

 it('pushes local changes through the sync client without blocking store writes',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-'));
  let store:Store|undefined;
  const client=mockClient();
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   const actor=store.login('manager','a-unique-long-password');
   const sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client);
   store.onCommitted=()=>sync.notifyLocalChange();
   store.transaction(s=>checkout(s,actor,{key:crypto.randomUUID(),lines:[{id:'cw-fried-chicken-wings-1-pc',qty:1,notes:''}],discount:0,type:'Takeaway',token:'01',payment:'Cash',tendered:12000},false));
   await sync.flushNow();
   expect(store.read().orders).toHaveLength(1);
   expect(client.calls.some(c=>c.startsWith('orders:'))).toBe(true);
   expect(client.calls).toContain('meta');
  }finally{
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('pulls missing remote orders into local sqlite',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-pull-'));
  let store:Store|undefined;
  const remoteOrder=sampleOrder('remote-order-1','CW-2001','remote-key-1');
  let remoteRows=[{id:remoteOrder.id,reference:remoteOrder.reference,request_key:remoteOrder.key,payload:remoteOrder,updated_at:remoteOrder.created}];
  const client=mockClient({
   async listOrders(){return remoteRows;}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   const sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client);
   store.onCommitted=()=>sync.notifyLocalChange();
   await sync.flushNow(); // initial push
   await sync.flushNow(); // pull
   expect(store.read().orders.some(o=>o.id==='remote-order-1')).toBe(true);
  }finally{
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('deletes local rows when previously synced remote rows disappear',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-del-'));
  let store:Store|undefined;
  const remoteOrder=sampleOrder('remote-order-del','CW-3001','remote-key-del');
  let remoteRows=[{id:remoteOrder.id,reference:remoteOrder.reference,request_key:remoteOrder.key,payload:remoteOrder,updated_at:remoteOrder.created}];
  const client=mockClient({
   async listOrders(){return remoteRows;}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   const sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client);
   store.onCommitted=()=>sync.notifyLocalChange();
   await sync.flushNow();
   await sync.flushNow();
   expect(store.read().orders.some(o=>o.id==='remote-order-del')).toBe(true);
   remoteRows=[];
   await sync.flushNow();
   expect(store.read().orders.some(o=>o.id==='remote-order-del')).toBe(false);
  }finally{
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('pushes local deletions to supabase for previously synced ids',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-push-del-'));
  let store:Store|undefined;
  const client=mockClient();
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   const actor=store.login('manager','a-unique-long-password');
   const sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client);
   store.onCommitted=()=>sync.notifyLocalChange();
   const order=store.transaction(s=>checkout(s,actor,{key:crypto.randomUUID(),lines:[{id:'cw-fried-chicken-wings-1-pc',qty:1,notes:''}],discount:0,type:'Takeaway',token:'01',payment:'Cash',tendered:12000},false));
   await sync.flushNow();
   store.transaction(s=>{s.orders=s.orders.filter(o=>o.id!==order.id);s.jobs=s.jobs.filter(j=>j.orderId!==order.id);});
   await sync.flushNow();
   expect(client.calls).toContain('deleteOrders:1');
   expect(client.calls.some(c=>c.startsWith('deleteJobs:')&&c!=='deleteJobs:0')).toBe(true);
  }finally{
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('pulls remote expenses into local sqlite for shared web↔desktop lists',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-exp-pull-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  const remoteExpense={id:'remote-exp-1',date:'2026-11-22',amount:50000,category:'Chicken',note:'Yesterday stock'};
  const client=mockClient({
   async listExpenses(){return [{id:remoteExpense.id,shop_id:'default',payload:remoteExpense,updated_at:'2026-11-22T18:00:00.000Z'}];}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client);
   store.onCommitted=()=>sync!.notifyLocalChange();
   await sync.flushNow(); // initial push (no dirty from startup)
   await sync.flushNow(); // pull
   expect(store.read().expenses.some(e=>e.id==='remote-exp-1'&&e.date==='2026-11-22')).toBe(true);
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('keeps dirty when a local expense is saved during an in-flight push',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-exp-race-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  let releasePush!:()=>void;
  let reachedUpsert!:()=>void;
  const gate=new Promise<void>(resolve=>{releasePush=resolve;});
  const reached=new Promise<void>(resolve=>{reachedUpsert=resolve;});
  let expenses:any[]=[];
  const gated=mockClient({
   async upsertExpenses(rows:any[]){
    reachedUpsert();
    await gate;
    const map=new Map(expenses.map(e=>[e.id,e]));
    for(const row of rows)map.set(row.id,row);
    expenses=[...map.values()];
   },
   async listExpenses(){return expenses;}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},gated);
   store.onCommitted=()=>sync!.notifyLocalChange();
   store.transaction(s=>{s.expenses=[{id:'exp-a',date:'2026-11-23',amount:10000,category:'Oil'}];});
   const pushing=sync.flushNow();
   await reached;
   store.transaction(s=>{s.expenses=[...s.expenses,{id:'exp-b',date:'2026-11-23',amount:20000,category:'Grocery'}];});
   releasePush();
   await pushing;
   const dirty=Number((store.db.prepare('SELECT dirty FROM sync_cursor WHERE id=1').get() as {dirty:number}).dirty);
   expect(dirty).toBe(1);
   await sync.flushNow();
   expect(expenses.some((e:any)=>e.id==='exp-b')).toBe(true);
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('polls web print queue even when local sync is dirty',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-queue-dirty-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  const remoteOrder=sampleOrder('web-bill-1','CW-20261128-0001','web-bill-key-1');
  const queuedJob={
   id:'web-job-1',orderId:remoteOrder.id,kind:'counter' as const,state:'queued' as const,
   printer:'',copy:false,reason:'',attempts:[] as {at:string;outcome:string}[]
  };
  const remoteOrders=[{id:remoteOrder.id,reference:remoteOrder.reference,request_key:remoteOrder.key,payload:remoteOrder,updated_at:remoteOrder.created}];
  const remoteJobs=[{id:queuedJob.id,order_id:queuedJob.orderId,kind:queuedJob.kind,state:queuedJob.state,payload:queuedJob,updated_at:remoteOrder.created}];
  const seen:string[][]=[];
  const client=mockClient({
   async listQueuedJobs(){return remoteJobs.filter(j=>j.state==='queued');},
   async listOrdersByIds(ids:string[]){return remoteOrders.filter(o=>ids.includes(o.id));}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client,{
    onQueuedJobs:ids=>seen.push([...ids])
   });
   store.onCommitted=()=>sync!.notifyLocalChange();
   store.transaction(s=>{s.settings.counter='Counter Printer';s.expenses=[{id:'local-exp',date:'2026-11-28',amount:100,category:'Oil'}];});
   expect(Number((store.db.prepare('SELECT dirty FROM sync_cursor WHERE id=1').get() as {dirty:number}).dirty)).toBe(1);
   await sync.pollPrintQueue();
   const job=store.read().jobs.find(j=>j.id==='web-job-1');
   expect(job?.state).toBe('queued');
   expect(job?.printer).toBe('Counter Printer');
   expect(seen).toEqual([['web-job-1']]);
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('polls remote queued jobs and notifies once without downgrading local submitted state',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-queue-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  const remoteOrder=sampleOrder('remote-bill-1','CW-9001','remote-bill-key-1');
  const queuedJob={
   id:'remote-job-1',orderId:remoteOrder.id,kind:'counter' as const,state:'queued' as const,
   printer:'Bill',copy:false,reason:'',attempts:[] as {at:string;outcome:string}[]
  };
  let remoteOrders=[{id:remoteOrder.id,reference:remoteOrder.reference,request_key:remoteOrder.key,payload:remoteOrder,updated_at:remoteOrder.created}];
  let remoteJobs=[{id:queuedJob.id,order_id:queuedJob.orderId,kind:queuedJob.kind,state:queuedJob.state,payload:queuedJob,updated_at:remoteOrder.created}];
  const seen:string[][]=[];
  const client=mockClient({
   async listOrders(){return remoteOrders;},
   async listJobs(){return remoteJobs;},
   async listQueuedJobs(){return remoteJobs.filter(j=>j.state==='queued');},
   async listOrdersByIds(ids:string[]){return remoteOrders.filter(o=>ids.includes(o.id));}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client,{
    onQueuedJobs:ids=>seen.push([...ids])
   });
   store.onCommitted=()=>sync!.notifyLocalChange();
   await sync.flushNow();
   await sync.pollPrintQueue();
   expect(store.read().jobs.some(j=>j.id==='remote-job-1'&&j.state==='queued')).toBe(true);
   expect(seen).toEqual([['remote-job-1']]);

   store.transaction(s=>{const j=s.jobs.find(j=>j.id==='remote-job-1')!;j.state='submitted';j.attempts.push({at:new Date().toISOString(),outcome:'ok'});});
   await sync.flushNow(); // push submitted status so the queue poll is not skipped while dirty
   remoteJobs=[{...remoteJobs[0],state:'queued',payload:{...queuedJob,state:'queued'}}];
   await sync.pollPrintQueue();
   expect(store.read().jobs.find(j=>j.id==='remote-job-1')?.state).toBe('submitted');
   expect(seen).toHaveLength(1);
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('re-queues and dispatches a locally failed job when web explicitly requests a retry',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-retry-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  const order=sampleOrder('retry-bill-1','CW-20261206-0001','retry-key-1');
  const failedJob={
   id:'retry-job-1',orderId:order.id,kind:'counter' as const,state:'failed' as const,
   printer:'Bill',copy:false,reason:'',attempts:[{at:'2026-12-06T10:00:00.000Z',outcome:'Printer offline'}]
  };
  const remoteOrders=[{id:order.id,reference:order.reference,request_key:order.key,payload:order,updated_at:order.created}];
  let remoteJobs:any[]=[{id:failedJob.id,order_id:failedJob.orderId,kind:failedJob.kind,state:failedJob.state,payload:failedJob,updated_at:'2026-12-06T10:00:00.000Z'}];
  const seen:string[][]=[];
  const client=mockClient({
   async listOrders(){return remoteOrders;},
   async listJobs(){return remoteJobs;},
   async listQueuedJobs(){return remoteJobs.filter(j=>j.state==='queued');},
   async listOrdersByIds(ids:string[]){return remoteOrders.filter(o=>ids.includes(o.id));}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client,{
    onQueuedJobs:ids=>seen.push([...ids])
   });
   store.onCommitted=()=>sync!.notifyLocalChange();
   await sync.flushNow();
   await sync.flushNow(); // pulls order & failedJob locally
   expect(store.read().jobs.find(j=>j.id==='retry-job-1')?.state).toBe('failed');

   const retriedPayload={
    ...failedJob,
    state:'queued' as const,
    attempts:[...failedJob.attempts,{at:'2026-12-06T10:05:00.000Z',outcome:'Queued from web for retry'}]
   };
   remoteJobs=[{...remoteJobs[0],state:'queued',payload:retriedPayload,updated_at:'2026-12-06T10:05:00.000Z'}];
   await sync.pollPrintQueue();
   expect(store.read().jobs.find(j=>j.id==='retry-job-1')?.state).toBe('queued');
   expect(seen).toEqual([['retry-job-1']]);
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('preserves local desktop counter and kitchen printer names when remote meta has empty printers',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-printer-keep-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  let remoteMeta:any=null;
  const client=mockClient({
   async getMeta(){return remoteMeta?[remoteMeta]:[];},
   async upsertMeta(payload:unknown,revision:number){remoteMeta={id:'default',payload,revision,updated_at:'2026-12-06T12:00:00.000Z'};}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   store.transaction(s=>{s.settings.counter='TVS RP 3230';s.settings.kitchen='Kitchen Printer';});
   sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client);
   store.onCommitted=()=>sync!.notifyLocalChange();
   await sync.flushNow(); // push initial local settings

   // Simulate Cloud Web saving settings without USB printer access (empty counter/kitchen)
   const current=store.read();
   remoteMeta={
    id:'default',
    revision:2,
    updated_at:'2026-12-06T12:05:00.000Z',
    payload:{version:current.version,catalogVersion:current.catalogVersion,items:current.items,categories:current.categories,settings:{...current.settings,shop:'Chef Warriors Updated',counter:'',kitchen:''},sequence:current.sequence}
   };
   await sync.flushNow(); // pull remoteMeta
   const after=store.read();
   expect(after.settings.shop).toBe('Chef Warriors Updated');
   expect(after.settings.counter).toBe('TVS RP 3230');
   expect(after.settings.kitchen).toBe('Kitchen Printer');

   // Selecting a printer on Cloud Web updates the Desktop printer when non-empty
   remoteMeta={
    ...remoteMeta,
    revision:3,
    updated_at:'2026-12-06T12:10:00.000Z',
    payload:{...remoteMeta.payload,settings:{...current.settings,shop:'Chef Warriors Updated',counter:'TVS-E RP 3230',kitchen:''}}
   };
   await sync.flushNow();
   expect(store.read().settings.counter).toBe('TVS-E RP 3230');
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('syncs web expense creates, edits and deletes even when local sync is dirty or audit fails',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-sync-exp-dirty-'));
  let store:Store|undefined;
  let sync:ReturnType<typeof createCloudSync>|undefined;
  let remoteExpenses:any[]=[];
  const client=mockClient({
   async upsertExpenses(rows:any[]){
    const map=new Map(remoteExpenses.map(e=>[e.id,e]));
    for(const row of rows)map.set(row.id,row);
    remoteExpenses=[...map.values()];
   },
   async deleteExpenses(ids:string[]){remoteExpenses=remoteExpenses.filter(e=>!ids.includes(e.id));},
   async listExpenses(){return remoteExpenses;},
   async upsertAudit(){throw Error('Simulated audit table error');}
  });
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('manager','a-unique-long-password','admin');
   sync=createCloudSync(store,{url:'https://example.supabase.co',serviceKey:'key',shopId:'default'},client);
   store.onCommitted=()=>sync!.notifyLocalChange();
   await sync.flushNow();

   // Local dirty state (e.g. unsynced local expense) + new web expense at same time
   store.transaction(s=>{s.expenses=[{id:'local-1',date:'2026-12-13',amount:10000,category:'Chicken'}];});
   remoteExpenses=[{id:'web-1',shop_id:'default',payload:{id:'web-1',date:'2026-12-13',amount:5000,category:'Oil'},updated_at:'2026-12-13T10:00:00.000Z'}];
   await sync.pollExpenses();
   expect(store.read().expenses.map(e=>e.id).sort()).toEqual(['local-1','web-1']);

   await sync.flushNow();
   expect(remoteExpenses.map(e=>e.id).sort()).toEqual(['local-1','web-1']);
  }finally{
   sync?.stop();
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });
});
