import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {Store} from '../database/store';
import type {DesktopStatus,Expense,Order,State} from '../../src/domain/model';
import {expenseSchema,highestBillNumber,itemSchema,normalizeExpenses,settingsSchema} from '../../src/domain/model';
import {SupabaseRestClient,type ExpensePrintRequest,type ExpensePrintMeta,type RemoteExpense,type RemoteMeta,type TestPrintMeta,type TestPrintRequest} from './client';
import type {SupabaseSyncConfig} from './config';

type Cursor={last_push_at:string|null;last_pull_at:string|null;last_remote_updated_at:string|null;dirty:number;revision:number};

function ensureCursor(db:DatabaseSync){
 db.exec(`CREATE TABLE IF NOT EXISTS sync_cursor(
  id INTEGER PRIMARY KEY CHECK(id=1),
  last_push_at TEXT,
  last_pull_at TEXT,
  last_remote_updated_at TEXT,
  dirty INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1
 ); INSERT OR IGNORE INTO sync_cursor(id,dirty,revision) VALUES(1,0,1);
 CREATE TABLE IF NOT EXISTS sync_known(
  kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  PRIMARY KEY(kind, record_id)
 );
 CREATE TABLE IF NOT EXISTS sync_expense_known(
  record_id TEXT PRIMARY KEY,
  hash TEXT NOT NULL
 );`);
}

function readCursor(db:DatabaseSync):Cursor{
 ensureCursor(db);
 return db.prepare('SELECT last_push_at,last_pull_at,last_remote_updated_at,dirty,revision FROM sync_cursor WHERE id=1').get() as Cursor;
}

function markDirty(db:DatabaseSync){
 ensureCursor(db);
 db.prepare('UPDATE sync_cursor SET dirty=1 WHERE id=1').run();
}

function readKnown(db:DatabaseSync,kind:string){
 ensureCursor(db);
 return new Set((db.prepare('SELECT record_id FROM sync_known WHERE kind=?').all(kind) as {record_id:string}[]).map(r=>r.record_id));
}

function writeKnown(db:DatabaseSync,kind:string,ids:Iterable<string>){
 ensureCursor(db);
 db.prepare('DELETE FROM sync_known WHERE kind=?').run(kind);
 const insert=db.prepare('INSERT INTO sync_known(kind,record_id) VALUES(?,?)');
 for(const id of ids)insert.run(kind,id);
}

function fingerprint(payload:unknown){
 return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function expenseFingerprint(e:Expense){
 return fingerprint({id:e.id,date:e.date,amount:e.amount,category:e.category,note:e.note||''});
}

function readExpenseKnown(db:DatabaseSync):Map<string,string>{
 ensureCursor(db);
 const map=new Map<string,string>();
 for(const row of db.prepare('SELECT record_id,hash FROM sync_expense_known').all() as {record_id:string;hash:string}[]){
  map.set(row.record_id,row.hash);
 }
 for(const id of readKnown(db,'expenses')){
  if(!map.has(id))map.set(id,'');
 }
 return map;
}

function writeExpenseKnown(db:DatabaseSync,entries:Map<string,string>){
 ensureCursor(db);
 db.prepare('DELETE FROM sync_expense_known').run();
 const insert=db.prepare('INSERT INTO sync_expense_known(record_id,hash) VALUES(?,?)');
 for(const [id,hash] of entries)insert.run(id,hash);
 writeKnown(db,'expenses',entries.keys());
}

function reconcileRemoteExpenses(
 current:Expense[]|undefined,
 remoteRows:RemoteExpense[],
 knownExpenses:Map<string,string>,
 isDirty:boolean,
 lastPushAt:string|null
):{expenses:Expense[];nextKnown:Map<string,string>}{
 const local=normalizeExpenses(current);
 const localById=new Map(local.map(e=>[e.id,e]));
 const remoteById=new Map<string,{expense:Expense;hash:string;updatedAt:string}>();
 for(const row of remoteRows){
  const parsed=expenseSchema.safeParse(row.payload);
  if(!parsed.success||parsed.data.id!==row.id)continue;
  const expense=parsed.data as Expense;
  remoteById.set(expense.id,{expense,hash:expenseFingerprint(expense),updatedAt:row.updated_at||''});
 }
 const nextById=new Map<string,Expense>();
 const nextKnown=new Map<string,string>(knownExpenses);
 for(const [id,localExp] of localById){
  const localHash=expenseFingerprint(localExp);
  const knownHash=knownExpenses.get(id);
  const remote=remoteById.get(id);
  if(!remote){
   if(knownHash!==undefined){
    if(!isDirty||knownHash===localHash){
     nextKnown.delete(id);
     continue;
    }
    nextById.set(id,localExp);
    continue;
   }
   nextById.set(id,localExp);
   continue;
  }
  if(remote.hash===localHash){
   nextById.set(id,remote.expense);
   nextKnown.set(id,remote.hash);
   continue;
  }
  if(!isDirty||(knownHash!==undefined&&knownHash===localHash)){
   nextById.set(id,remote.expense);
   nextKnown.set(id,remote.hash);
   continue;
  }
  if(knownHash!==undefined&&knownHash===remote.hash){
   nextById.set(id,localExp);
   continue;
  }
  if(lastPushAt&&remote.updatedAt>lastPushAt){
   nextById.set(id,remote.expense);
   nextKnown.set(id,remote.hash);
  }else{
   nextById.set(id,localExp);
  }
 }
 for(const [id,remote] of remoteById){
  if(localById.has(id))continue;
  if(knownExpenses.has(id)&&isDirty)continue;
  nextById.set(id,remote.expense);
  nextKnown.set(id,remote.hash);
 }
 return {expenses:[...nextById.values()],nextKnown};
}

export type CloudSync={
 enabled:boolean;
 notifyLocalChange:()=>void;
 start:()=>void;
 stop:()=>void;
 flushNow:()=>Promise<void>;
 /** Pull only remote queued print jobs and notify the desktop worker. */
 pollPrintQueue:()=>Promise<void>;
 /** Pull remote expenses (works even while local push is pending). */
 pollExpenses:()=>Promise<void>;
 pushPresence:()=>Promise<void>;
 getSyncInfo:()=>{lastPushAt:string|null;lastPullAt:string|null};
};

export type CloudSyncOptions={
 onQueuedJobs?:(ids:string[])=>void;
 getDesktopStatus?:()=>Promise<DesktopStatus|null>;
 onTestPrint?:(req:TestPrintRequest)=>Promise<{ok:boolean;detail:string}>;
 onExpensePrint?:(req:ExpensePrintRequest)=>Promise<{ok:boolean;detail:string}>;
};

const JOB_STATE_RANK:Record<State['jobs'][number]['state'],number>={
 preview:0,
 queued:1,
 submitting:2,
 failed:3,
 unknown:3,
 submitted:4
};

/** Never let a stale remote row downgrade a local print that already progressed, while allowing explicit web retries of failed jobs. */
function mergeJobState(existing:State['jobs'][number],incoming:State['jobs'][number]){
 if(existing.state==='failed'&&incoming.state==='queued'&&(incoming.attempts?.length||0)>(existing.attempts?.length||0)){
  Object.assign(existing,incoming);
  return;
 }
 const existingRank=JOB_STATE_RANK[existing.state]??0;
 const incomingRank=JOB_STATE_RANK[incoming.state]??0;
 if(incomingRank<existingRank)return;
 if(incomingRank===existingRank&&(incoming.attempts?.length||0)<(existing.attempts?.length||0))return;
 Object.assign(existing,incoming);
}

export function createNoopCloudSync():CloudSync{
 const noop=async()=>{};
 return {enabled:false,notifyLocalChange(){},start(){},stop(){},flushNow:noop,pollPrintQueue:noop,pollExpenses:noop,pushPresence:noop,getSyncInfo:()=>({lastPushAt:null,lastPullAt:null})};
}

export function createCloudSync(store:Store,config:SupabaseSyncConfig,client:SupabaseRestClient=new SupabaseRestClient(config),options:CloudSyncOptions={}):CloudSync{
 let timer:ReturnType<typeof setTimeout>|undefined;
 let interval:ReturnType<typeof setInterval>|undefined;
 let queueInterval:ReturnType<typeof setInterval>|undefined;
 let expenseInterval:ReturnType<typeof setInterval>|undefined;
 let presenceInterval:ReturnType<typeof setInterval>|undefined;
 let running=false;
 let queueRunning=false;
 let expenseRunning=false;
 let presenceRunning=false;
 let handledTestPrintId='';
 let handledExpensePrintId='';
 let stopped=false;
 let applyingRemote=false;
 /** Bumps on every local dirty mark so a mid-push save is not cleared as clean. */
 let dirtyGeneration=0;
 let pushGeneration=0;

 function schedule(delay=800){
  if(stopped)return;
  if(timer)clearTimeout(timer);
  timer=setTimeout(()=>{void cycle();},delay);
 }

 async function push(){
  const cursor=readCursor(store.db);
  if(!cursor.dirty&&cursor.last_push_at)return;
  pushGeneration=dirtyGeneration;
  const state=store.read();
  const metaPayload={
   version:state.version,
   catalogVersion:state.catalogVersion,
   items:state.items,
   categories:state.categories,
   settings:state.settings,
   sequence:state.sequence
  };
  const revision=Number(cursor.revision||1)+1;
  const now=new Date().toISOString();
  const localOrderIds=new Set(state.orders.map(o=>o.id));
  const localJobIds=new Set(state.jobs.map(j=>j.id));
  const localExpenses=normalizeExpenses(state.expenses);
  const localExpenseById=new Map(localExpenses.map(e=>[e.id,e]));
  const users=store.db.prepare('SELECT username,salt,hash,role,active FROM users').all().map((u:any)=>({username:String(u.username),salt:String(u.salt),hash:String(u.hash),role:String(u.role),active:Number(u.active)===1,updated_at:now}));
  const localUsernames=new Set(users.map(u=>u.username));

  const knownOrders=readKnown(store.db,'orders');
  const knownJobs=readKnown(store.db,'jobs');
  const knownUsers=readKnown(store.db,'users');
  const knownExpenses=readExpenseKnown(store.db);
  const deleteOrderIds=[...knownOrders].filter(id=>!localOrderIds.has(id));
  const deleteJobIds=[...knownJobs].filter(id=>!localJobIds.has(id));
  const deleteUsernames=[...knownUsers].filter(name=>!localUsernames.has(name));
  const deleteExpenseIds=[...knownExpenses.keys()].filter(id=>!localExpenseById.has(id));

  // Remote FK: remove jobs before orders.
  await client.deleteJobs(deleteJobIds);
  await client.deleteOrders(deleteOrderIds);
  await client.deleteUsers(deleteUsernames);
  await client.deleteExpenses(deleteExpenseIds);

  const orders=state.orders.map(o=>({id:o.id,reference:o.reference,request_key:o.key,payload:o,updated_at:o.created||now}));
  const jobs=state.jobs.map(j=>({id:j.id,order_id:j.orderId,kind:j.kind,state:j.state,payload:j,updated_at:j.attempts.slice(-1)[0]?.at||now}));
  const changedExpenses=localExpenses.filter(e=>knownExpenses.get(e.id)!==expenseFingerprint(e));
  const expenses=changedExpenses.map(e=>({id:e.id,shop_id:config.shopId,payload:e,updated_at:now}));
  const audit=state.audit.map(a=>({fingerprint:fingerprint(a),payload:a}));
  await client.upsertMeta(metaPayload,revision);
  // Skip local orders that collide with a different remote id on reference/key (avoids 409 sticky dirty).
  let ordersToPush=orders;
  try{
   await client.upsertOrders(ordersToPush);
  }catch(error){
   const message=error instanceof Error?error.message:'';
   if(!/Supabase 409/.test(message))throw error;
   const remote=await client.listOrders();
   const remoteByRef=new Map(remote.map(o=>[o.reference,o]));
   const remoteByKey=new Map(remote.map(o=>[o.request_key,o]));
   ordersToPush=orders.filter(o=>{
    const byRef=remoteByRef.get(o.reference);
    if(byRef&&byRef.id!==o.id)return false;
    const byKey=remoteByKey.get(o.request_key);
    if(byKey&&byKey.id!==o.id)return false;
    return true;
   });
   await client.upsertOrders(ordersToPush);
   console.warn(`POS cloud sync skipped ${orders.length-ordersToPush.length} order(s) with remote reference/key conflict`);
  }
  await client.upsertJobs(jobs);
  await client.upsertUsers(users);
  await client.upsertExpenses(expenses);
  try{
   await client.upsertAudit(audit);
  }catch(error){
   console.warn('POS audit sync deferred',error instanceof Error?error.message:error);
  }

  writeKnown(store.db,'orders',localOrderIds);
  writeKnown(store.db,'jobs',localJobIds);
  writeKnown(store.db,'users',localUsernames);
  const nextExpenseKnown=new Map(knownExpenses);
  for(const id of deleteExpenseIds)nextExpenseKnown.delete(id);
  for(const e of changedExpenses)nextExpenseKnown.set(e.id,expenseFingerprint(e));
  writeExpenseKnown(store.db,nextExpenseKnown);
  // Keep dirty if another local write landed while this push was in flight.
  if(dirtyGeneration!==pushGeneration){
   store.db.prepare('UPDATE sync_cursor SET last_push_at=?,revision=?,dirty=1 WHERE id=1').run(now,revision);
   schedule(400);
   return;
  }
  store.db.prepare('UPDATE sync_cursor SET dirty=0,last_push_at=?,revision=? WHERE id=1').run(now,revision);
  // Pull soon so web/friend expense rows arrive without waiting a full minute.
  schedule(1200);
 }

 async function pull(){
  const cursor=readCursor(store.db);
  if(cursor.dirty)return;
  const remoteMetaRows=await client.getMeta();
  const remoteMeta=remoteMetaRows[0];
  const remoteOrders=await client.listOrders();
  const remoteJobs=await client.listJobs();
  const remoteUsers=await client.listUsers();
  const remoteExpenses=await client.listExpenses();
  const remoteOrderIds=new Set(remoteOrders.map(o=>o.id));
  const remoteJobIds=new Set(remoteJobs.map(j=>j.id));
  const remoteUsernames=new Set(remoteUsers.map(u=>u.username));
  const remoteExpenseIds=new Set(remoteExpenses.map(e=>e.id));
  const knownOrders=readKnown(store.db,'orders');
  const knownJobs=readKnown(store.db,'jobs');
  const knownUsers=readKnown(store.db,'users');
  const knownExpenses=readExpenseKnown(store.db);
  // Only delete locally when we previously saw the row on remote (avoids wiping unsynced local creates).
  const removeOrderIds=new Set([...knownOrders].filter(id=>!remoteOrderIds.has(id)));
  const removeJobIds=new Set([...knownJobs].filter(id=>!remoteJobIds.has(id)));
  const removeUsernames=[...knownUsers].filter(name=>!remoteUsernames.has(name));

  applyingRemote=true;
  let newlyQueued:string[]=[];
  let nextExpenseKnown=knownExpenses;
  try{
   newlyQueued=store.transaction(s=>{
    if(removeOrderIds.size)s.orders=s.orders.filter(o=>!removeOrderIds.has(o.id));
    if(removeJobIds.size||removeOrderIds.size)s.jobs=s.jobs.filter(j=>!removeJobIds.has(j.id)&&!removeOrderIds.has(j.orderId));

    const byId=new Map(s.orders.map(o=>[o.id,o]));
    const byKey=new Map(s.orders.map(o=>[o.key,o]));
    const byRef=new Map(s.orders.map(o=>[o.reference,o]));
    for(const row of remoteOrders){
     const order=row.payload as Order;
     if(!order?.id||order.id!==row.id)continue;
     const existing=byId.get(row.id);
     if(existing){
      Object.assign(existing,order);
      continue;
     }
     if(byKey.has(row.request_key)||byRef.has(row.reference))continue;
     s.orders.unshift(order);
     byId.set(order.id,order);byKey.set(order.key,order);byRef.set(order.reference,order);
    }

    const jobById=new Map(s.jobs.map(j=>[j.id,j]));
    const queuedIds:string[]=[];
    for(const row of remoteJobs){
     const job=row.payload as State['jobs'][number];
     if(!job?.id||job.id!==row.id)continue;
     if(!s.orders.some(o=>o.id===job.orderId))continue;
     const existing=jobById.get(row.id);
     if(existing){
      const previous=existing.state;
      mergeJobState(existing,job);
      if(previous!=='queued'&&existing.state==='queued')queuedIds.push(existing.id);
      continue;
     }
     s.jobs.push(job);
     jobById.set(job.id,job);
     if(job.state==='queued')queuedIds.push(job.id);
    }

    const reconciled=reconcileRemoteExpenses(s.expenses,remoteExpenses,knownExpenses,false,cursor.last_push_at);
    s.expenses=reconciled.expenses;
    nextExpenseKnown=reconciled.nextKnown;

    if(remoteMeta?.payload&&(!cursor.last_remote_updated_at||remoteMeta.updated_at!==cursor.last_remote_updated_at)){
     const payload=remoteMeta.payload as Partial<State>;
     try{
      if(Array.isArray(payload.items))payload.items.forEach(i=>itemSchema.parse(i));
      if(payload.settings)settingsSchema.parse(payload.settings);
      if(Array.isArray(payload.items))s.items=payload.items as State['items'];
      if(Array.isArray(payload.categories))s.categories=payload.categories as string[];
      if(payload.settings){
       const remoteSettings=settingsSchema.parse(payload.settings);
       // Adopt remote non-empty printer chosen on Cloud Web, while never letting empty remote fields wipe local printer.
       s.settings={
        ...remoteSettings,
        counter:remoteSettings.counter||s.settings.counter,
        kitchen:remoteSettings.kitchen||s.settings.kitchen
       };
      }
      if(typeof payload.catalogVersion==='string')s.catalogVersion=payload.catalogVersion;
      if(Number.isInteger(payload.sequence))s.sequence=Math.max(s.sequence,Number(payload.sequence));
     }catch{/* ignore invalid remote meta */}
    }
    s.sequence=highestBillNumber(s.orders,s.sequence);
    return queuedIds;
   });

   for(const user of remoteUsers){
    if(user.role!=='admin'&&user.role!=='cashier')continue;
    const row=store.db.prepare('SELECT username FROM users WHERE username=?').get(user.username);
    if(row){
     store.db.prepare('UPDATE users SET salt=?,hash=?,role=?,active=? WHERE username=?').run(user.salt,user.hash,user.role,user.active?1:0,user.username);
    }else{
     store.db.prepare('INSERT INTO users(username,salt,hash,role,active) VALUES(?,?,?,?,?)').run(user.username,user.salt,user.hash,user.role,user.active?1:0);
    }
   }
   for(const username of removeUsernames){
    const admins=Number((store.db.prepare("SELECT count(*) AS n FROM users WHERE role='admin' AND active=1").get() as {n:number}).n);
    const target=store.db.prepare('SELECT role,active FROM users WHERE username=?').get(username) as {role:string;active:number}|undefined;
    if(!target)continue;
    if(target.role==='admin'&&target.active===1&&admins<=1)continue;
    store.db.prepare('DELETE FROM users WHERE username=?').run(username);
   }
  }finally{
   applyingRemote=false;
  }

  writeKnown(store.db,'orders',remoteOrderIds);
  writeKnown(store.db,'jobs',remoteJobIds);
  writeKnown(store.db,'users',remoteUsernames);
  writeExpenseKnown(store.db,nextExpenseKnown);
  const now=new Date().toISOString();
  store.db.prepare('UPDATE sync_cursor SET last_pull_at=?, last_remote_updated_at=COALESCE(?, last_remote_updated_at) WHERE id=1').run(now,remoteMeta?.updated_at||null);
  if(newlyQueued.length)options.onQueuedJobs?.(newlyQueued);
 }

 /** Lightweight two-way expense pull: adopts new/edited/deleted web expenses even while other local changes are pending push. */
 async function runExpensePoll(){
  if(expenseRunning||running||stopped)return;
  const cursor=readCursor(store.db);
  expenseRunning=true;
  try{
   const remoteExpenses=await client.listExpenses();
   const knownExpenses=readExpenseKnown(store.db);
   let nextExpenseKnown=knownExpenses;
   applyingRemote=true;
   try{
    store.transaction(s=>{
     const reconciled=reconcileRemoteExpenses(s.expenses,remoteExpenses,knownExpenses,Boolean(cursor.dirty),cursor.last_push_at);
     s.expenses=reconciled.expenses;
     nextExpenseKnown=reconciled.nextKnown;
    });
   }finally{
    applyingRemote=false;
   }
   writeExpenseKnown(store.db,nextExpenseKnown);
  }catch(error){
   console.warn('POS expense sync deferred',error instanceof Error?error.message:error);
  }finally{
   expenseRunning=false;
  }
 }

 async function pushDesktopPresence(){
  if(presenceRunning||stopped||!options.getDesktopStatus)return;
  presenceRunning=true;
  try{
   const status=await options.getDesktopStatus();
   if(status)await client.upsertDesktopPresence?.(status);
  }catch(error){
   console.warn('POS desktop presence deferred',error instanceof Error?error.message:error);
  }finally{
   presenceRunning=false;
  }
 }

 async function runPrintQueuePoll(){
  // Important: do not require dirty=0. Web/phone print jobs must print even when local sync push is stuck.
  if(queueRunning||running||stopped)return;
  queueRunning=true;
  try{
   const [remoteJobs,testPrintRows,expensePrintRows]=await Promise.all([
    client.listQueuedJobs(),
    options.onTestPrint?(client.getTestPrint?.().catch(()=>[] as RemoteMeta[])??Promise.resolve([] as RemoteMeta[])):Promise.resolve([] as RemoteMeta[]),
    options.onExpensePrint?(client.getExpensePrint?.().catch(()=>[] as RemoteMeta[])??Promise.resolve([] as RemoteMeta[])):Promise.resolve([] as RemoteMeta[])
   ]);
   const testMeta=testPrintRows?.[0]?.payload as TestPrintMeta|undefined;
   const testReq=testMeta?.request;
   if(testReq?.id&&testReq.id!==handledTestPrintId&&testMeta?.result?.id!==testReq.id&&options.onTestPrint){
    const requestedAt=Date.parse(testReq.requestedAt||'');
    if(!Number.isFinite(requestedAt)||Date.now()-requestedAt<120_000){
     handledTestPrintId=testReq.id;
     try{
      const outcome=await options.onTestPrint(testReq);
      await client.upsertTestPrint?.({result:{id:testReq.id,ok:outcome.ok,detail:outcome.detail,completedAt:new Date().toISOString()}});
     }catch(error){
      await client.upsertTestPrint?.({result:{id:testReq.id,ok:false,detail:error instanceof Error?error.message:'Remote test print failed',completedAt:new Date().toISOString()}}).catch(()=>{});
     }
    }
   }
   const expenseMeta=expensePrintRows?.[0]?.payload as ExpensePrintMeta|undefined;
   const expenseReq=expenseMeta?.request;
   if(expenseReq?.id&&expenseReq.id!==handledExpensePrintId&&expenseMeta?.result?.id!==expenseReq.id&&options.onExpensePrint){
    const requestedAt=Date.parse(expenseReq.requestedAt||'');
    if(!Number.isFinite(requestedAt)||Date.now()-requestedAt<120_000){
     handledExpensePrintId=expenseReq.id;
     try{
      const outcome=await options.onExpensePrint(expenseReq);
      await client.upsertExpensePrint?.({result:{id:expenseReq.id,ok:outcome.ok,detail:outcome.detail,completedAt:new Date().toISOString()}});
     }catch(error){
      await client.upsertExpensePrint?.({result:{id:expenseReq.id,ok:false,detail:error instanceof Error?error.message:'Remote expense print failed',completedAt:new Date().toISOString()}}).catch(()=>{});
     }
    }
   }
   if(!remoteJobs.length)return;
   const orderIds=[...new Set(remoteJobs.map(j=>j.order_id).filter(Boolean))];
   const remoteOrders=await client.listOrdersByIds(orderIds);
   applyingRemote=true;
   let newlyQueued:string[]=[];
   try{
    newlyQueued=store.transaction(s=>{
     const byId=new Map(s.orders.map(o=>[o.id,o]));
     const byKey=new Map(s.orders.map(o=>[o.key,o]));
     const byRef=new Map(s.orders.map(o=>[o.reference,o]));
     for(const row of remoteOrders){
      const order=row.payload as Order;
      if(!order?.id||order.id!==row.id)continue;
      const existing=byId.get(row.id);
      if(existing){Object.assign(existing,order);continue;}
      // Prefer remote web order when only reference collides with a different local id.
      const refHit=byRef.get(row.reference);
      const keyHit=byKey.get(row.request_key);
      if(refHit&&refHit.id!==order.id){
       s.orders=s.orders.filter(o=>o.id!==refHit.id);
       byId.delete(refHit.id);byKey.delete(refHit.key);byRef.delete(refHit.reference);
      }else if(keyHit&&keyHit.id!==order.id){
       s.orders=s.orders.filter(o=>o.id!==keyHit.id);
       byId.delete(keyHit.id);byKey.delete(keyHit.key);byRef.delete(keyHit.reference);
      }else if(byKey.has(row.request_key)||byRef.has(row.reference))continue;
      s.orders.unshift(order);
      byId.set(order.id,order);byKey.set(order.key,order);byRef.set(order.reference,order);
     }
     const jobById=new Map(s.jobs.map(j=>[j.id,j]));
     const queuedIds:string[]=[];
     for(const row of remoteJobs){
      const job=row.payload as State['jobs'][number];
      if(!job?.id||job.id!==row.id)continue;
      if(!s.orders.some(o=>o.id===job.orderId))continue;
      // Stamp shop printer from local settings so remote jobs print on this desktop.
      if(!job.printer)job.printer=s.settings[job.kind]||s.settings.counter||'';
      const existing=jobById.get(row.id);
      if(existing){
       const previous=existing.state;
       mergeJobState(existing,job);
       if(!existing.printer)existing.printer=job.printer;
       if(previous!=='queued'&&existing.state==='queued')queuedIds.push(existing.id);
       continue;
      }
      s.jobs.push(job);
      jobById.set(job.id,job);
      if(job.state==='queued')queuedIds.push(job.id);
     }
     return queuedIds;
    });
   }finally{
    applyingRemote=false;
   }
   if(newlyQueued.length)options.onQueuedJobs?.(newlyQueued);
  }catch(error){
   console.warn('POS remote print queue deferred',error instanceof Error?error.message:error);
  }finally{
   queueRunning=false;
  }
 }

 async function cycle(){
  if(running||stopped)return;
  running=true;
  try{
   const cursor=readCursor(store.db);
   // Push and pull in separate cycles so a just-pushed local row is not
   // immediately removed when a stale/empty remote snapshot is read.
   if(cursor.dirty||!cursor.last_push_at)await push();
   else await pull();
  }catch(error){
   console.warn('POS cloud sync deferred',error instanceof Error?error.message:error);
  }finally{
   running=false;
  }
 }

 return {
  enabled:true,
  notifyLocalChange(){
   if(applyingRemote)return;
   try{markDirty(store.db);dirtyGeneration+=1;}catch{/* never block POS */}
   schedule();
  },
  start(){
   stopped=false;
   // Do not force dirty on startup — pull first when already synced so web expenses appear.
   schedule(1500);
   interval=setInterval(()=>{void cycle();},10000);
   queueInterval=setInterval(()=>{void runPrintQueuePoll();},2000);
   expenseInterval=setInterval(()=>{void runExpensePoll();},3000);
   presenceInterval=setInterval(()=>{void pushDesktopPresence();},20000);
   void runPrintQueuePoll();
   void runExpensePoll();
   void pushDesktopPresence();
  },
  stop(){
   stopped=true;
   if(timer)clearTimeout(timer);
   if(interval)clearInterval(interval);
   if(queueInterval)clearInterval(queueInterval);
   if(expenseInterval)clearInterval(expenseInterval);
   if(presenceInterval)clearInterval(presenceInterval);
  },
  async flushNow(){await cycle();},
  async pollPrintQueue(){await runPrintQueuePoll();},
  async pollExpenses(){await runExpensePoll();},
  async pushPresence(){await pushDesktopPresence();},
  getSyncInfo(){
   try{const c=readCursor(store.db);return {lastPushAt:c.last_push_at,lastPullAt:c.last_pull_at};}
   catch{return {lastPushAt:null,lastPullAt:null};}
  }
 };
}
