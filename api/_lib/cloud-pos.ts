import {createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import * as engine from '../../src/application/engine';
import {amendOrderSchema,checkoutSchema,desktopStatusSchema,expensePrintInputSchema,expenseSchema,highestBillNumber,itemSchema,normalizeExpenses,settingsSchema,type DesktopStatus,type Role,type Session,type StaffUser,type State} from '../../src/domain/model';
import {initialState} from '../../src/domain/seed';
import {readSupabaseEnv,sb,sbOptional,type SupabaseEnv} from './supabase';

type UserRow={username:string;salt:string;hash:string;role:'admin'|'cashier';active:boolean};
type MetaRow={id:string;payload:unknown;revision:number;updated_at:string};
type OrderRow={id:string;reference:string;request_key:string;payload:unknown};
type JobRow={id:string;order_id:string;kind:string;state:string;payload:unknown};
type ExpenseRow={id:string;shop_id:string;payload:unknown;updated_at:string};
type AuditRow={payload:State['audit'][number]};

const ORDER_PAGE_SIZE=1000;
const MAX_CLOUD_ORDERS=20000;
const loginAttempts=new Map<string,{count:number;lockedUntil:number}>();

function hashPassword(password:string,salt:string){
 return scryptSync(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024}).toString('hex');
}

function auditFingerprint(entry:State['audit'][number]){
 return createHash('sha256').update(JSON.stringify(entry)).digest('hex');
}

async function persistCloudAudit(env:SupabaseEnv,entries:State['audit']){
 if(!entries.length)return;
 await sbOptional(env,'pos_audit?on_conflict=fingerprint',undefined,{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(entries.map(a=>({fingerprint:auditFingerprint(a),payload:a})))});
}

async function loadAllOrders(env:SupabaseEnv){
 const all:OrderRow[]=[];
 for(let offset=0;offset<MAX_CLOUD_ORDERS;offset+=ORDER_PAGE_SIZE){
  const page=await sb<OrderRow[]>(env,`pos_orders?select=id,reference,request_key,payload&order=updated_at.desc&limit=${ORDER_PAGE_SIZE}&offset=${offset}`);
  all.push(...page);
  if(page.length<ORDER_PAGE_SIZE)break;
 }
 return all;
}

async function ensurePhotoBucket(env:SupabaseEnv){
 const headers={apikey:env.serviceKey,Authorization:`Bearer ${env.serviceKey}`,'Content-Type':'application/json'};
 const existing=await fetch(`${env.url}/storage/v1/bucket/product-photos`,{headers});
 if(existing.ok)return true;
 const created=await fetch(`${env.url}/storage/v1/bucket`,{method:'POST',headers,body:JSON.stringify({id:'product-photos',name:'product-photos',public:true})});
 return created.ok||created.status===409;
}

async function persistCloudPhoto(env:SupabaseEnv,itemId:string,photo:string|undefined){
 if(!photo?.startsWith('data:image/jpeg;base64,'))return photo;
 try{
  if(!await ensurePhotoBucket(env))return photo;
  const base64=photo.slice(photo.indexOf(',')+1).replace(/\s+/g,'');
  const bytes=Buffer.from(base64,'base64');
  if(!bytes.length||bytes.length>350000)return photo;
  const objectPath=`${env.shopId}/${itemId.replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80)}.jpg`;
  const upload=await fetch(`${env.url}/storage/v1/object/product-photos/${objectPath}`,{method:'POST',headers:{apikey:env.serviceKey,Authorization:`Bearer ${env.serviceKey}`,'Content-Type':'image/jpeg','x-upsert':'true'},body:bytes});
  if(!upload.ok)return photo;
  return `${env.url}/storage/v1/object/public/product-photos/${objectPath}`;
 }catch{return photo;}
}

async function loadStateWithRevision(env:SupabaseEnv,includeAudit=false):Promise<{state:State;revision:number}>{
 const metaRows=await sb<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(env.shopId)}&select=id,payload,revision,updated_at`);
 let meta=metaRows[0];
 if(!meta){
  const seed=initialState();
  await sb(env,'pos_meta?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({id:env.shopId,payload:{version:seed.version,catalogVersion:seed.catalogVersion,items:seed.items,categories:seed.categories,settings:seed.settings,sequence:seed.sequence},revision:1,updated_at:new Date().toISOString()})});
  meta=(await sb<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(env.shopId)}&select=id,payload,revision,updated_at`))[0];
 }
 const payload=meta.payload as Partial<State>;
 const [orders,jobs,expenseRows,auditRows,desktopRows]=await Promise.all([
  loadAllOrders(env),
  sb<JobRow[]>(env,`pos_print_jobs?select=id,order_id,kind,state,payload&order=updated_at.desc&limit=2000`),
  sbOptional<ExpenseRow[]>(env,`pos_expenses?shop_id=eq.${encodeURIComponent(env.shopId)}&select=id,shop_id,payload,updated_at&order=updated_at.desc`,[]),
  includeAudit?sbOptional<AuditRow[]>(env,'pos_audit?select=payload&limit=300',[]):Promise.resolve([] as AuditRow[]),
  sbOptional<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(`${env.shopId}:desktop`)}&select=id,payload,revision,updated_at`,[])
 ]);
 let expenses=normalizeExpenses(expenseRows.map(row=>row.payload));
 // One-time move of legacy expenses that lived inside pos_meta.payload.
 if(!expenses.length){
  const legacy=normalizeExpenses(payload.expenses);
  if(legacy.length){
   try{await upsertExpenses(env,legacy);expenses=legacy;}catch{expenses=legacy;}
  }
 }
 const parsedOrders=orders.map(row=>row.payload as State['orders'][number]).filter(Boolean);
 const orderIds=new Set(parsedOrders.map(o=>o.id));
 const parsedJobs=jobs.map(row=>row.payload as State['jobs'][number]).filter(j=>j&&(orderIds.has(j.orderId)||j.state==='queued'||j.state==='submitting'));
 const items=Array.isArray(payload.items)?payload.items as State['items']:initialState().items;
 const audit=auditRows.map(r=>r.payload).filter(a=>a&&typeof a.at==='string').sort((a,b)=>a.at.localeCompare(b.at));
 const desktopParsed=desktopStatusSchema.safeParse(desktopRows[0]?.payload);
 const state:State={
  version:1,
  catalogVersion:typeof payload.catalogVersion==='string'?payload.catalogVersion:initialState().catalogVersion,
  items,
  categories:Array.isArray(payload.categories)?payload.categories as string[]:initialState().categories,
  settings:payload.settings?settingsSchema.parse(payload.settings):initialState().settings,
  sequence:Number.isInteger(payload.sequence)?Number(payload.sequence):1000,
  expenses,
  orders:parsedOrders,
  jobs:parsedJobs,
  audit,
  ...(desktopParsed.success?{desktopStatus:desktopParsed.data}:{})
 };
 state.sequence=highestBillNumber(state.orders,state.sequence);
 return {state,revision:Number(meta.revision||1)};
}

async function loadState(env:SupabaseEnv,includeAudit=false):Promise<State>{
 return (await loadStateWithRevision(env,includeAudit)).state;
}

class ConcurrentConflictError extends Error{}

async function saveMetaChecked(env:SupabaseEnv,state:State,expectedRevision:number){
 const payload={version:state.version,catalogVersion:state.catalogVersion,items:state.items,categories:state.categories,settings:state.settings,sequence:state.sequence};
 const updated=await sb<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(env.shopId)}&revision=eq.${expectedRevision}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({payload,revision:expectedRevision+1,updated_at:new Date().toISOString()})});
 if(!Array.isArray(updated)||!updated.length)throw new ConcurrentConflictError('Another terminal updated POS data. Retrying…');
}

async function withMetaRetry<T>(env:SupabaseEnv,fn:(state:State,revision:number)=>Promise<T>):Promise<T>{
 for(let attempt=0;attempt<3;attempt++){
  const {state,revision}=await loadStateWithRevision(env,false);
  try{
   return await fn(state,revision);
  }catch(e){
   if(e instanceof ConcurrentConflictError&&attempt<2)continue;
   if(e instanceof ConcurrentConflictError)throw Error('POS data was updated simultaneously by another user. Please retry.');
   throw e;
  }
 }
 throw Error('POS data was updated simultaneously. Please retry.');
}

async function upsertExpenses(env:SupabaseEnv,expenses:State['expenses']){
 if(!expenses.length)return;
 const now=new Date().toISOString();
 await sb(env,'pos_expenses?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(expenses.map(e=>({id:e.id,shop_id:env.shopId,payload:e,updated_at:now})))});
}

async function deleteExpenseRow(env:SupabaseEnv,id:string){
 await sb(env,`pos_expenses?id=eq.${encodeURIComponent(id)}&shop_id=eq.${encodeURIComponent(env.shopId)}`,{method:'DELETE',headers:{Prefer:'return=minimal'}});
}

async function upsertOrder(env:SupabaseEnv,order:State['orders'][number]){
 await sb(env,'pos_orders?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:order.id,reference:order.reference,request_key:order.key,payload:order,updated_at:order.created||new Date().toISOString()})});
}

async function upsertJobs(env:SupabaseEnv,jobs:State['jobs']){
 if(!jobs.length)return;
 await sb(env,'pos_print_jobs?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(jobs.map(j=>({id:j.id,order_id:j.orderId,kind:j.kind,state:j.state,payload:j,updated_at:new Date().toISOString()})))});
}

async function listUsers(env:SupabaseEnv){
 return sb<UserRow[]>(env,'pos_users?select=username,salt,hash,role,active');
}

async function upsertUser(env:SupabaseEnv,user:UserRow){
 await sb(env,'pos_users?on_conflict=username',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({...user,updated_at:new Date().toISOString()})});
}

export async function invokeCloudPos(method:string,args:unknown[],session:Session|null):Promise<{result:unknown;session:Session|null;clearSession?:boolean}>{
 const env=readSupabaseEnv();
 const authed=()=>{if(!session)throw Error('Sign in required');return session;};
 const admin=()=>engine.requireAdmin(authed());

 switch(method){
  case 'authStatus':{
   const users=await listUsers(env);
   const activeSession=session&&users.some(u=>u.username===session.username&&u.active)?session:null;
   return {result:{setup:users.length===0,session:activeSession},session:activeSession,clearSession:!!session&&!activeSession};
  }
  case 'login':{
   const username=z.string().min(3).max(40).parse(args[0]);
   const password=z.string().min(12).max(128).parse(args[1]);
   const setup=Boolean(args[2]);
   const attemptKey=username.toLowerCase();
   const attempt=loginAttempts.get(attemptKey);
   if(attempt&&Date.now()<attempt.lockedUntil)throw Error('Too many attempts. Wait one minute.');
   const users=await listUsers(env);
   if(setup){
    if(users.length)throw Error('Administrator already configured');
    if(!/^[a-zA-Z0-9_.-]{3,40}$/.test(username))throw Error('Use a 3–40 character username and a 12–128 character password');
    const salt=randomBytes(16).toString('hex');
    await upsertUser(env,{username,salt,hash:hashPassword(password,salt),role:'admin',active:true});
   }
   const row=(await listUsers(env)).find(u=>u.username===username&&u.active);
   const computed=Buffer.from(hashPassword(password,String(row?.salt||'dummy-salt')),'hex');
   if(!row||!timingSafeEqual(computed,Buffer.from(String(row.hash),'hex'))){
    const nextCount=(attempt?.count||0)+1;
    if(nextCount>=5)loginAttempts.set(attemptKey,{count:0,lockedUntil:Date.now()+60000});
    else loginAttempts.set(attemptKey,{count:nextCount,lockedUntil:0});
    throw Error('Invalid credentials');
   }
   loginAttempts.delete(attemptKey);
   const next={username:row.username,role:row.role};
   return {result:next,session:next};
  }
  case 'logout':
   return {result:undefined,session:null,clearSession:true};
  case 'state':{
   const actor=authed();
   const state=await loadState(env,actor.role==='admin');
   if(actor.role==='cashier')state.audit=[];
   return {result:state,session};
  }
  case 'checkout':{
   const actor=authed();
   const input=checkoutSchema.parse(args[0]);
   const order=await withMetaRetry(env,async(state,revision)=>{
    const existing=state.orders.find(o=>o.key===input.key);
    if(existing)return existing;
    const beforeAudit=state.audit.length;
    const created=engine.checkout(state,actor,input,false);
    await saveMetaChecked(env,state,revision);
    await upsertOrder(env,created);
    await upsertJobs(env,state.jobs.filter(j=>j.orderId===created.id));
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
    return created;
   });
   return {result:order,session};
  }
  case 'cancel':{
   const actor=authed();
   const id=z.string().parse(args[0]);
   const reason=z.string().max(300).parse(args[1]);
   await withMetaRetry(env,async(state,revision)=>{
    const beforeAudit=state.audit.length;
    engine.cancel(state,actor,id,reason);
    const order=state.orders.find(o=>o.id===id)!;
    await saveMetaChecked(env,state,revision);
    await upsertOrder(env,order);
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
   });
   return {result:undefined,session};
  }
  case 'amendOrder':{
   const actor=authed();
   const input=amendOrderSchema.parse(args[0]);
   const order=await withMetaRetry(env,async(state,revision)=>{
    const beforeAudit=state.audit.length;
    const amended=engine.amendOrder(state,actor,input,false);
    await saveMetaChecked(env,state,revision);
    await upsertOrder(env,amended);
    await upsertJobs(env,state.jobs.filter(j=>j.orderId===amended.id&&j.state==='queued').slice(-2));
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
    return amended;
   });
   return {result:order,session};
  }
  case 'saveItem':{
   const actor=authed();
   const incoming=itemSchema.parse(args[0]);
   const photo=await persistCloudPhoto(env,incoming.id,incoming.photo);
   const item=itemSchema.parse(photo&&photo!==incoming.photo?{...incoming,photo}:incoming);
   await withMetaRetry(env,async(state,revision)=>{
    const beforeAudit=state.audit.length;
    engine.saveItem(state,actor,item);
    await saveMetaChecked(env,state,revision);
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
   });
   return {result:undefined,session};
  }
  case 'deleteItem':{
   const actor=authed();
   const id=z.string().min(1).max(300).parse(args[0]);
   await withMetaRetry(env,async(state,revision)=>{
    const beforeAudit=state.audit.length;
    engine.deleteItem(state,actor,id);
    await saveMetaChecked(env,state,revision);
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
   });
   return {result:undefined,session};
  }
  case 'saveCategory':{
   const actor=admin();
   const name=z.string().trim().min(1).max(40).parse(args[0]);
   const previous=z.string().max(40).optional().parse(args[1]);
   await withMetaRetry(env,async(state,revision)=>{
    const beforeAudit=state.audit.length;
    if(state.categories.includes(name))throw Error('Category name already exists');
    if(previous){
     if(!state.categories.includes(previous))throw Error('Category not found');
     state.categories=state.categories.map(c=>c===previous?name:c);
     state.items.forEach(i=>{if(i.category===previous)i.category=name;});
    }else state.categories.push(name);
    engine.audit(state,actor,'category',name);
    await saveMetaChecked(env,state,revision);
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
   });
   return {result:undefined,session};
  }
  case 'deleteCategory':{
   const actor=authed();
   const name=z.string().trim().min(1).max(40).parse(args[0]);
   await withMetaRetry(env,async(state,revision)=>{
    const beforeAudit=state.audit.length;
    engine.deleteCategory(state,actor,name);
    await saveMetaChecked(env,state,revision);
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
   });
   return {result:undefined,session};
  }
  case 'saveSettings':{
   const actor=authed();
   const incoming=settingsSchema.parse(args[0]);
   await withMetaRetry(env,async(state,revision)=>{
    const beforeAudit=state.audit.length;
    const nextSettings={
     ...incoming,
     counter:incoming.counter||state.settings.counter,
     kitchen:incoming.kitchen||state.settings.kitchen
    };
    engine.saveSettings(state,actor,nextSettings);
    await saveMetaChecked(env,state,revision);
    await persistCloudAudit(env,state.audit.slice(beforeAudit));
   });
   return {result:undefined,session};
  }
  case 'saveExpense':{
   // Fast path: do not reload full POS state for a single expense write.
   const actor=engine.requireAdmin(authed());
   const expense=expenseSchema.parse(args[0]);
   await upsertExpenses(env,[expense]);
   await persistCloudAudit(env,[{at:new Date().toISOString(),actor:actor.username,action:'expense',record:expense.id,reason:expense.category}]);
   return {result:undefined,session};
  }
  case 'deleteExpense':{
   const actor=engine.requireAdmin(authed());
   const id=z.string().min(1).parse(args[0]);
   await deleteExpenseRow(env,id);
   await persistCloudAudit(env,[{at:new Date().toISOString(),actor:actor.username,action:'expense-delete',record:id,reason:''}]);
   return {result:undefined,session};
  }
  case 'addUser':{
   const actor=admin();
   const username=z.string().parse(args[0]);
   const password=z.string().parse(args[1]);
   const role:Role=z.enum(['admin','cashier']).optional().parse(args[2])||'cashier';
   if(!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)||password.length<12||password.length>128)throw Error('Use a 3–40 character username and a 12–128 character password');
   const users=await listUsers(env);
   if(users.some(u=>u.username.toLowerCase()===username.toLowerCase()))throw Error('Username already exists');
   const salt=randomBytes(16).toString('hex');
   await upsertUser(env,{username,salt,hash:hashPassword(password,salt),role,active:true});
   await persistCloudAudit(env,[{at:new Date().toISOString(),actor:actor.username,action:`create-${role}`,record:username,reason:''}]);
   return {result:undefined,session};
  }
  case 'listUsers':{
   admin();
   const users=await listUsers(env);
   const list:StaffUser[]=users.map(u=>({username:u.username,role:u.role,active:u.active})).sort((a,b)=>a.role.localeCompare(b.role)||a.username.localeCompare(b.username));
   return {result:list,session};
  }
  case 'setUserActive':{
   const actor=admin();
   const username=z.string().min(1).max(40).parse(args[0]);
   const active=z.boolean().parse(args[1]);
   if(!active&&username===actor.username)throw Error('You cannot disable your own active account');
   const users=await listUsers(env);
   const target=users.find(u=>u.username===username);
   if(!target)throw Error('Staff account not found');
   if(!active&&target.role==='admin'&&users.filter(u=>u.role==='admin'&&u.active).length<=1)throw Error('Keep at least one active administrator');
   await upsertUser(env,{...target,active});
   await persistCloudAudit(env,[{at:new Date().toISOString(),actor:actor.username,action:active?'enable-user':'disable-user',record:username,reason:''}]);
   return {result:undefined,session};
  }
  case 'resetUserPassword':{
   const actor=admin();
   const username=z.string().min(1).max(40).parse(args[0]);
   const password=z.string().parse(args[1]);
   if(password.length<12||password.length>128)throw Error('Use a 12–128 character password');
   const target=(await listUsers(env)).find(u=>u.username===username);
   if(!target)throw Error('Staff account not found');
   const salt=randomBytes(16).toString('hex');
   await upsertUser(env,{...target,salt,hash:hashPassword(password,salt)});
   await persistCloudAudit(env,[{at:new Date().toISOString(),actor:actor.username,action:'reset-password',record:username,reason:''}]);
   return {result:undefined,session};
  }
  case 'changePassword':{
   const actor=authed();
   const current=z.string().parse(args[0]);
   const next=z.string().parse(args[1]);
   if(next.length<12||next.length>128)throw Error('Use a 12–128 character password');
   if(next===current)throw Error('Choose a different password');
   const target=(await listUsers(env)).find(u=>u.username===actor.username&&u.active);
   const computed=Buffer.from(hashPassword(current,String(target?.salt||'dummy-salt')),'hex');
   if(!target||!timingSafeEqual(computed,Buffer.from(String(target.hash),'hex')))throw Error('Invalid credentials');
   const salt=randomBytes(16).toString('hex');
   await upsertUser(env,{...target,salt,hash:hashPassword(next,salt)});
   await persistCloudAudit(env,[{at:new Date().toISOString(),actor:actor.username,action:'change-password',record:actor.username,reason:''}]);
   return {result:undefined,session};
  }
  case 'print':{
   const actor=authed();
   const id=z.string().parse(args[0]);
   const reason=z.string().max(300).optional().parse(args[1])||'';
   const state=await loadState(env);
   const beforeAudit=state.audit.length;
   const job=engine.preparePrint(state,actor,id,reason);
   // Cloud web cannot print locally; failed retries must re-enter 'queued' so the desktop worker picks them up.
   if(job.state==='failed'){
    job.state='queued';
    job.attempts.push({at:new Date().toISOString(),outcome:'Queued from web for retry'});
    engine.audit(state,actor,'reprint-retry',job.id);
   }
   await upsertJobs(env,[job]);
   await persistCloudAudit(env,state.audit.slice(beforeAudit));
   return {result:job,session};
  }
  case 'printers':{
   admin();
   const rows=await sbOptional<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(`${env.shopId}:desktop`)}&select=id,payload,revision,updated_at`,[]);
   const parsed=desktopStatusSchema.safeParse(rows[0]?.payload);
   return {result:parsed.success?parsed.data.printers:[],session};
  }
  case 'testPrinter':{
   const actor=admin();
   const kind=z.enum(['counter','kitchen']).parse(args[0]);
   const {state}=await loadStateWithRevision(env,false);
   const desktop=state.desktopStatus;
   const seenAt=desktop?.lastSeen?Date.parse(desktop.lastSeen):NaN;
   if(!desktop||!Number.isFinite(seenAt)||Date.now()-seenAt>60_000){
    throw Error('Shop desktop POS is offline. Open Chef Warriors POS on the shop PC and try again.');
   }
   const printer=kind==='kitchen'?(state.settings.sharedPrinter?state.settings.counter:(state.settings.kitchen||state.settings.counter)):state.settings.counter;
   if(!printer)throw Error('Select and save the Bill printer in Settings first.');
   const requestId=crypto.randomUUID();
   const reqPayload={request:{id:requestId,kind,printer,requestedAt:new Date().toISOString(),requestedBy:actor.username}};
   await sb(env,'pos_meta?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:`${env.shopId}:test-print`,payload:reqPayload,revision:1,updated_at:new Date().toISOString()})});
   for(let i=0;i<3;i++){
    await new Promise(resolve=>setTimeout(resolve,1500));
    const check=await sbOptional<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(`${env.shopId}:test-print`)}&select=id,payload,revision,updated_at`,[]);
    const res=(check[0]?.payload as {result?:{id?:string;ok?:boolean;detail?:string}}|undefined)?.result;
    if(res?.id===requestId){
     if(!res.ok)throw Error(res.detail||'Shop desktop printer failed.');
     return {result:res.detail||`Printed on ${desktop.hostname} (${printer})`,session};
    }
   }
   return {result:`Test print queued for ${desktop.hostname} (${printer}). Check paper output.`,session};
  }
  case 'printExpenseBill':{
   const actor=admin();
   const input=expensePrintInputSchema.parse(args[0]);
   const desktopRows=await sbOptional<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(`${env.shopId}:desktop`)}&select=id,payload,revision,updated_at`,[]);
   const desktopParsed=desktopStatusSchema.safeParse(desktopRows[0]?.payload);
   const desktop=desktopParsed.success?desktopParsed.data:undefined;
   const seenAt=desktop?.lastSeen?Date.parse(desktop.lastSeen):NaN;
   if(!desktop||!Number.isFinite(seenAt)||Date.now()-seenAt>60_000){
    throw Error('Shop desktop POS is offline. Open Chef Warriors POS on the shop PC and try again.');
   }
   const requestId=crypto.randomUUID();
   const reqPayload={request:{id:requestId,input,requestedAt:new Date().toISOString(),requestedBy:actor.username}};
   await sb(env,'pos_meta?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:`${env.shopId}:expense-print`,payload:reqPayload,revision:1,updated_at:new Date().toISOString()})});
   for(let i=0;i<4;i++){
    await new Promise(resolve=>setTimeout(resolve,1200));
    const check=await sbOptional<MetaRow[]>(env,`pos_meta?id=eq.${encodeURIComponent(`${env.shopId}:expense-print`)}&select=id,payload,revision,updated_at`,[]);
    const res=(check[0]?.payload as {result?:{id?:string;ok?:boolean;detail?:string}}|undefined)?.result;
    if(res?.id===requestId){
     if(!res.ok)throw Error(res.detail||'Shop desktop printer failed.');
     return {result:res.detail||`Printed on ${desktop.hostname}`,session};
    }
   }
   return {result:`Expense bill queued for ${desktop.hostname}. Check paper output.`,session};
  }
  case 'backup':
  case 'restore':
   throw Error('Use Backup & recovery in the desktop POS for database export or restore.');
  case 'switchRole':
   throw Error('Sign in with your own staff account.');
  case 'reset':
   throw Error('Live POS data cannot be reset from this interface.');
  default:
   throw Error('Unknown POS action');
 }
}
