import {app,BrowserWindow,ipcMain,dialog,screen} from 'electron';
import {hostname} from 'node:os';
import {join} from 'node:path';
import {existsSync,mkdirSync,readdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {z} from 'zod';
import {AsyncLocalStorage} from 'node:async_hooks';
import {startBrowserServer,type ClientContext} from './browser-server';
import type {CloudSyncStatus,Result} from '../src/contracts/services';
import {Store} from './database/store';
import {closePrintWindow,dispatch,printThermalHtml} from './printing/printer';
import * as engine from '../src/application/engine';
import {amendOrderSchema,checkoutSchema,expensePrintInputSchema,expenseSchema,itemSchema,settingsSchema,type ExpensePrintInput,type Session,type Job} from '../src/domain/model';
import {expenseBillHtml} from '../src/domain/receipt';
import {loadSyncEnv,readSupabaseSyncConfig,writeSupabaseSyncConfig,type SupabaseSyncConfig} from './sync/config';
import {createCloudSync,createNoopCloudSync,type CloudSync} from './sync/engine';
import {SupabaseRestClient} from './sync/client';
import {checkForUpdate,downloadUpdate,getUpdateStatus,installUpdate,setupAutoUpdater} from './updater';
if(!app.isPackaged&&process.env.POS_TEST_DATA)app.setPath('userData',process.env.POS_TEST_DATA);
let store:Store,win:BrowserWindow,maintenance=false,databaseClosed=false;const activePrints=new Set<string>();const loginAttempts=new Map<string,{count:number;lockedUntil:number}>();
let cloudSync:CloudSync=createNoopCloudSync();
let activeSyncConfig:SupabaseSyncConfig|null=null;
async function listInstalledPrinters(){
 if(!win||win.isDestroyed())return [];
 return (await win.webContents.getPrintersAsync()).map(p=>p.name);
}
async function runThermalTestPrint(kind:'counter'|'kitchen',printerOverride?:string){
 const s=store.read();
 const fallback=kind==='kitchen'?(s.settings.sharedPrinter?s.settings.counter:(s.settings.kitchen||s.settings.counter)):s.settings.counter;
 const targetPrinter=printerOverride||fallback;
 const order={id:'test',reference:'TEST PRINT — NOT AN ORDER',key:'test-print',created:new Date().toISOString(),state:'paid' as const,type:'Takeaway' as const,token:'TEST ONLY',payment:'Cash' as const,tendered:0,change:0,lines:[{...s.items[0],name:'TEST ONLY — do not prepare',qty:1,price:0,notes:'Printer alignment and wrapping check'}],totals:{subtotal:0,discount:0,tax:0,rounding:0,total:0},settings:s.settings};
 return dispatch(order,{id:'test',orderId:'test',kind,printer:targetPrinter,copy:false,reason:'Labelled printer test',state:'queued',attempts:[]});
}
async function executeExpensePrint(input:ExpensePrintInput,actor:Session){
 const s=store.read();
 if(!s.settings.counter)throw Error('Assign the bill printer in Settings before printing expenses.');
 const html=expenseBillHtml({settings:s.settings,periodLabel:input.periodLabel,expenses:input.expenses,sales:input.sales,expenseTotal:input.expenseTotal,net:input.net,printedAt:input.printedAt});
 const height=Math.max(140000,(input.expenses.length*14000)+160000);
 const result=await printThermalHtml(html,s.settings.counter,s.settings.width,height);
 store.transaction(state=>engine.audit(state,actor,'expense-print',input.periodLabel,result.detail));
 if(result.state==='failed')throw Error(result.detail);
 return result.detail;
}
function startCloudSyncWithConfig(syncConfig:SupabaseSyncConfig|null){
 cloudSync.stop();
 activeSyncConfig=syncConfig;
 if(!syncConfig){cloudSync=createNoopCloudSync();return;}
 cloudSync=createCloudSync(store,syncConfig,new SupabaseRestClient(syncConfig),{
  onQueuedJobs:ids=>dispatchRemoteQueuedJobs(ids),
  getDesktopStatus:async()=>({hostname:hostname(),printers:await listInstalledPrinters(),lastSeen:new Date().toISOString(),appVersion:app.getVersion()}),
  onTestPrint:async req=>{
   const result=await runThermalTestPrint(req.kind,req.printer);
   store.transaction(s=>engine.audit(s,{username:req.requestedBy||'web-admin',role:'admin'},'printer-test',req.kind,result.detail));
   return {ok:result.state==='submitted',detail:result.detail};
  },
  onExpensePrint:async req=>{
   const input=expensePrintInputSchema.parse(req.input);
   try{
    const detail=await executeExpensePrint(input,{username:req.requestedBy||'web-admin',role:'admin'});
    return {ok:true,detail};
   }catch(error){
    return {ok:false,detail:error instanceof Error?error.message:'Expense print failed.'};
   }
  }
 });
 cloudSync.start();
}
function currentCloudSyncStatus():CloudSyncStatus{
 const info=cloudSync.getSyncInfo();
 return {
  connected:cloudSync.enabled&&!!activeSyncConfig,
  shopId:activeSyncConfig?.shopId||'default',
  url:activeSyncConfig?.url,
  desktopName:hostname(),
  lastPushAt:info.lastPushAt,
  lastPullAt:info.lastPullAt
 };
}
const pendingPrints=new Set<Promise<unknown>>();
const requestContext=new AsyncLocalStorage<ClientContext>();
const desktopClient:ClientContext={session:null,transport:'desktop'};
let browserServer:Awaited<ReturnType<typeof startBrowserServer>>|undefined;
const client=()=>{const value=requestContext.getStore();if(!value)throw Error('Missing client context');return value;};
const text=z.string().max(300);const auth=()=>{const session=client().session;if(!session)throw Error('Sign in required');if(!store.isUserActive(session.username)){client().session=null;throw Error('Sign in required');}return session;};const admin=()=>engine.requireAdmin(auth());
function backupName(label:string){return join(app.getPath('userData'),'backups',`${label}-${new Date().toISOString().replaceAll(':','-')}.sqlite`);}
function productPhotoPaths(itemId:string){const safe=`${itemId.replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80)||'item'}.jpg`;const folder=join(app.getPath('userData'),'product-photos');return {folder,fileName:safe,relative:`product-photos/${safe}`,absolute:join(folder,safe)};}
const itemSaveSchema=itemSchema.omit({photo:true}).extend({photo:z.string().max(400000).optional()});
function persistProductPhoto(itemId:string,photo:string|undefined){const paths=productPhotoPaths(itemId);mkdirSync(paths.folder,{recursive:true});if(photo?.startsWith('data:image/')){const comma=photo.indexOf(',');if(comma<0)throw Error('Invalid photo data');writeFileSync(paths.absolute,Buffer.from(photo.slice(comma+1),'base64'));return paths.relative;}if(photo?.startsWith('product-photos/')&&/^product-photos\/[a-zA-Z0-9_.-]+\.jpg$/.test(photo)){if(photo!==paths.relative&&existsSync(join(paths.folder,photo.slice('product-photos/'.length)))){/* keep existing shared name */}return photo;}if(existsSync(paths.absolute))unlinkSync(paths.absolute);return undefined;}
/** Sessionless submit for already-queued/failed jobs (local checkout + remote Dubai queue). */
async function submitPrintJob(id:string):Promise<Job>{
 if(maintenance)throw Error('Database maintenance is in progress');
 if(activePrints.has(id))throw Error('Already submitting');
 const current=store.read().jobs.find(j=>j.id===id);
 if(!current)throw Error('Print job not found');
 if(current.state!=='queued'&&current.state!=='failed')return structuredClone(current);
 activePrints.add(id);
 try{
  let job=structuredClone(current);
  const order=store.read().orders.find(o=>o.id===job.orderId);
  if(!order)throw Error('Order not found');
  store.transaction(s=>{
   const j=s.jobs.find(j=>j.id===id);
   if(!j||(j.state!=='queued'&&j.state!=='failed')){if(j)job=structuredClone(j);return;}
   j.printer=s.settings[j.kind]||j.printer;
   j.state='submitting';
   j.attempts.push({at:new Date().toISOString(),outcome:'submitting'});
   job=structuredClone(j);
  });
  if(job.state!=='submitting')return job;
  const outcome=await dispatch(order,job);
  return store.transaction(s=>{
   const j=s.jobs.find(j=>j.id===id)!;
   j.state=outcome.state;
   j.attempts.push({at:new Date().toISOString(),outcome:outcome.detail});
   return structuredClone(j);
  });
 }finally{activePrints.delete(id);}
}
async function printJob(id:string,reason=''):Promise<Job>{
 const actor=auth();
 if(maintenance)throw Error('Database maintenance is in progress');
 const job=store.transaction(s=>engine.preparePrint(s,actor,id,reason));
 return submitPrintJob(job.id);
}
function dispatchRemoteQueuedJobs(ids:string[]){
 if(!ids.length||maintenance)return;
 const jobs=store.read().jobs.filter(j=>ids.includes(j.id)&&j.state==='queued');
 if(!jobs.length)return;
 const byOrder=new Map<string,typeof jobs>();
 for(const job of jobs){
  const list=byOrder.get(job.orderId)||[];
  list.push(job);
  byOrder.set(job.orderId,list);
 }
 for(const list of byOrder.values()){
  const printing=(async()=>{for(const job of list){try{await submitPrintJob(job.id);}catch{/* keep remaining jobs */}}})();
  pendingPrints.add(printing);void printing.finally(()=>pendingPrints.delete(printing));
 }
}
function register(){const handlers:Record<string,(...args:any[])=>unknown>={
 authStatus:()=>({setup:!store.hasUsers(),session:client().session}),
 login:(u,p,setup)=>{const username=z.string().max(40).parse(u),password=z.string().max(128).parse(p),key=username.toLowerCase();const attempt=loginAttempts.get(key);if(attempt&&Date.now()<attempt.lockedUntil)throw Error('Too many attempts. Wait one minute.');if(setup){if(store.hasUsers())throw Error('Administrator already configured');store.addUser(username,password,'admin');}try{client().session=store.login(username,password);loginAttempts.delete(key);return client().session;}catch(e){const nextCount=(attempt?.count||0)+1;if(nextCount>=5)loginAttempts.set(key,{count:0,lockedUntil:Date.now()+60000});else loginAttempts.set(key,{count:nextCount,lockedUntil:0});throw e;}},
 logout:()=>{client().session=null;},switchRole:()=>{throw Error('Demo role switching is disabled on desktop');},reset:()=>{throw Error('Desktop data cannot be reset from this interface');},
 state:()=>{const actor=auth();const s=store.read();if(actor.role==='cashier')s.audit=[];return s;},
 checkout:async raw=>{const actor=auth(),input=checkoutSchema.parse(raw);const {order,jobs,existed}=store.checkoutFast(input.key,s=>engine.checkout(s,actor,input,false));if(existed)return order;
  // Two customer bills share one printer, so they must print in order.
  const printing=(async()=>{for(const job of jobs){try{await submitPrintJob(job.id);}catch{/* keep remaining jobs */}}})();
  pendingPrints.add(printing);void printing.finally(()=>pendingPrints.delete(printing));return order;},
 saveItem:raw=>{const incoming=itemSaveSchema.parse(raw);const photo=persistProductPhoto(incoming.id,incoming.photo);const item={...incoming,...(photo?{photo}:{})};if(!photo)delete (item as {photo?:string}).photo;return store.transaction(s=>engine.saveItem(s,auth(),itemSchema.parse(item)));},
 deleteItem:id=>store.transaction(s=>engine.deleteItem(s,auth(),text.parse(id))),
 saveCategory:(raw,old)=>{admin();const name=z.string().trim().min(1).max(40).parse(raw),previous=z.string().max(40).optional().parse(old);store.transaction(s=>{if(s.categories.includes(name))throw Error('Category name already exists');if(previous){if(!s.categories.includes(previous))throw Error('Category not found');s.categories=s.categories.map(c=>c===previous?name:c);s.items.forEach(i=>{if(i.category===previous)i.category=name;});}else s.categories.push(name);engine.audit(s,auth(),'category',name);});},
 deleteCategory:raw=>{const name=z.string().trim().min(1).max(40).parse(raw);store.transaction(s=>engine.deleteCategory(s,auth(),name));},
 saveSettings:raw=>store.transaction(s=>engine.saveSettings(s,auth(),settingsSchema.parse(raw))),
 saveExpense:raw=>store.transaction(s=>engine.saveExpense(s,auth(),expenseSchema.parse(raw))),
 deleteExpense:id=>store.transaction(s=>engine.deleteExpense(s,auth(),text.parse(id))),
 cancel:(id,reason)=>store.transaction(s=>engine.cancel(s,auth(),text.parse(id),text.parse(reason))),
 amendOrder:async raw=>{const actor=auth(),input=amendOrderSchema.parse(raw);const order=store.transaction(s=>engine.amendOrder(s,actor,input,false));const jobs=store.read().jobs.filter(j=>j.orderId===order.id&&j.state==='queued').slice(-2);const printing=(async()=>{for(const job of jobs){try{await submitPrintJob(job.id);}catch{/* keep remaining jobs */}}})();pendingPrints.add(printing);void printing.finally(()=>pendingPrints.delete(printing));return order;},
 printers:async()=>{admin();const list=await listInstalledPrinters();void cloudSync.pushPresence();return list;},
 print:(id,reason)=>printJob(text.parse(id),z.string().max(300).optional().parse(reason)),
 testPrinter:async raw=>{const actor=auth();engine.requireAdmin(actor);const kind=z.enum(['counter','kitchen']).parse(raw);const result=await runThermalTestPrint(kind);store.transaction(s=>engine.audit(s,actor,'printer-test',kind,result.detail));if(result.state!=='submitted')throw Error(result.detail);return result.detail;},
 printExpenseBill:async raw=>{
  const actor=auth();engine.requireAdmin(actor);
  const input=expensePrintInputSchema.parse(raw);
  return executeExpensePrint(input,actor);
 },
 addUser:(u,p,r)=>{const actor=admin(),username=z.string().parse(u),role=z.enum(['admin','cashier']).optional().parse(r)||'cashier';store.addUser(username,z.string().parse(p),role);store.transaction(s=>engine.audit(s,actor,`create-${role}`,username));},
 listUsers:()=>{admin();return store.listUsers();},
 setUserActive:(u,active)=>{const actor=admin(),username=z.string().min(1).max(40).parse(u),next=z.boolean().parse(active);if(!next&&username===actor.username)throw Error('You cannot disable your own active account');store.setUserActive(username,next);if(!next){if(desktopClient.session?.username===username)desktopClient.session=null;browserServer?.invalidateUserSessions(username);}store.transaction(s=>engine.audit(s,actor,next?'enable-user':'disable-user',username));},
 resetUserPassword:(u,p)=>{const actor=admin(),username=z.string().min(1).max(40).parse(u);store.resetUserPassword(username,z.string().parse(p));if(desktopClient.session?.username===username)desktopClient.session=null;browserServer?.invalidateUserSessions(username);store.transaction(s=>engine.audit(s,actor,'reset-password',username));},
 changePassword:(cur,next)=>{const actor=auth();store.changePassword(actor.username,z.string().parse(cur),z.string().parse(next));store.transaction(s=>engine.audit(s,actor,'change-password',actor.username));},
 backup:async()=>{admin();if(client().transport!=='desktop')throw Error('Use the desktop POS for backups');if(activePrints.size)throw Error('Wait for print submissions to finish');const result=await dialog.showSaveDialog(win,{title:'Export backup to an external device',defaultPath:`chefwarriors-${new Date().toISOString().slice(0,10)}.sqlite`,filters:[{name:'SQLite backup',extensions:['sqlite']}]});if(result.canceled||!result.filePath)throw Error('Backup cancelled');if(result.filePath===store.filename)throw Error('Choose an export destination outside the live database');if(activePrints.size)throw Error('Wait for print submissions to finish');maintenance=true;try{await store.backup(result.filePath);store.transaction(s=>engine.audit(s,auth(),'backup','database'));return 'Consistent backup exported';}finally{maintenance=false;}},
 restore:async()=>{admin();if(client().transport!=='desktop')throw Error('Use the desktop POS for restores');if(activePrints.size)throw Error('Wait for print submissions to finish');const chosen=await dialog.showOpenDialog(win,{title:'Restore validated database backup',properties:['openFile'],filters:[{name:'SQLite backup',extensions:['sqlite']}]});if(chosen.canceled||!chosen.filePaths[0])throw Error('Restore cancelled');if(activePrints.size)throw Error('Wait for print submissions to finish');maintenance=true;try{await store.restore(chosen.filePaths[0],backupName('pre-restore'));desktopClient.session=null;browserServer?.invalidateSessions();return 'Restored. Sign in using credentials from the backup.';}finally{maintenance=false;}},
 getUpdateStatus:()=>{auth();return getUpdateStatus();},
 checkForUpdate:async()=>{admin();if(client().transport!=='desktop')throw Error('App updates are available only in the desktop POS.');return checkForUpdate();},
 downloadUpdate:async()=>{admin();if(client().transport!=='desktop')throw Error('App updates are available only in the desktop POS.');return downloadUpdate();},
 installUpdate:()=>{admin();if(client().transport!=='desktop')throw Error('App updates are available only in the desktop POS.');if(activePrints.size||pendingPrints.size)throw Error('Wait for print submissions to finish, then install the update.');return installUpdate(()=>!activePrints.size&&!pendingPrints.size&&!maintenance);},
 getCloudSyncStatus:()=>{admin();return currentCloudSyncStatus();},
 connectCloudSync:async raw=>{
  const actor=admin();
  const input=z.object({url:z.string().trim().min(8).max(300),serviceKey:z.string().trim().min(20).max(1000),shopId:z.string().trim().max(80).optional()}).parse(raw);
  const candidate:SupabaseSyncConfig={url:input.url.replace(/\/$/,''),serviceKey:input.serviceKey,shopId:input.shopId||'default'};
  await new SupabaseRestClient(candidate).getMeta();
  const saved=writeSupabaseSyncConfig(app.getPath('userData'),candidate);
  startCloudSyncWithConfig(saved);
  await cloudSync.pushPresence();
  void cloudSync.flushNow();
  store.transaction(s=>engine.audit(s,actor,'cloud-connect',saved.shopId));
  return currentCloudSyncStatus();
 }
 };
 const invoke=(method:string,args:unknown[],context:ClientContext):Promise<Result<unknown>>=>requestContext.run(context,async()=>{
  try{if(!Object.hasOwn(handlers,method))throw Error('Unknown POS action');if(maintenance&&method!=='authStatus')throw Error('Database maintenance in progress');return {ok:true as const,data:await handlers[method](...args)};}catch(e){const message=e instanceof z.ZodError?'Invalid input. Check required fields and numeric limits.':e instanceof Error?e.message:'Operation failed';return {ok:false as const,kind:message.includes('permission')||message.includes('Sign in')?'unauthorized' as const:'operational' as const,error:message};}
 });
 for(const method of Object.keys(handlers))ipcMain.handle('pos:'+method,async(event,...args)=>{
  if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)return {ok:false,kind:'unauthorized',error:'Unauthorized IPC sender'};
  return invoke(method,args,desktopClient);
 });
 return invoke;
}
if(!app.requestSingleInstanceLock())app.quit();else {
 app.whenReady().then(async()=>{const userData=app.getPath('userData');mkdirSync(join(userData,'backups'),{recursive:true});store=new Store(join(userData,'restaurant.sqlite'));
 loadSyncEnv([join(process.cwd(),'.env'),join(userData,'.env')]);
 const syncConfig=readSupabaseSyncConfig(userData);
 startCloudSyncWithConfig(syncConfig);
 store.onCommitted=()=>cloudSync.notifyLocalChange();
 if(cloudSync.enabled&&process.env.POS_TEST_DATA)console.info('POS cloud sync enabled');
 if(process.env.POS_TEST_DATA)console.info('POS database opened');if(store.hasUsers()){if(process.env.POS_TEST_DATA)console.info('POS startup backup started');await store.backup(backupName('startup'));if(process.env.POS_TEST_DATA)console.info('POS startup backup completed');const files=readdirSync(join(userData,'backups')).filter(f=>f.startsWith('startup-')).sort();for(const name of files.slice(0,-10))unlinkSync(join(userData,'backups',name));} const workArea=screen.getPrimaryDisplay().workAreaSize;win=new BrowserWindow({width:Math.min(1440,workArea.width),height:Math.min(920,workArea.height),minWidth:960,minHeight:580,backgroundColor:'#09151e',autoHideMenuBar:true,webPreferences:{preload:join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});if(workArea.width<=1400||workArea.height<=820)win.maximize();win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));const invoke=register();try{mkdirSync(join(userData,'product-photos'),{recursive:true});browserServer=await startBrowserServer({root:join(__dirname,'../dist'),photoRoot:join(userData,'product-photos'),development:!app.isPackaged,port:!app.isPackaged&&process.env.POS_TEST_DATA&&process.env.POS_TEST_BROWSER_PORT?z.coerce.number().int().min(1024).max(65535).parse(process.env.POS_TEST_BROWSER_PORT):undefined,invoke});}catch(e){dialog.showErrorBox('Browser access unavailable',`Desktop billing is available, but the local browser server could not start: ${String(e)}`);}await win.loadFile(join(__dirname,'../dist/index.html'));setupAutoUpdater(win);}).catch(e=>{console.error('POS startup failed',e);dialog.showErrorBox('Cannot start Chef Warriors POS',String(e));app.quit();});
 app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});app.on('window-all-closed',()=>app.quit());app.on('before-quit',event=>{if(databaseClosed)return;if(pendingPrints.size){event.preventDefault();void Promise.allSettled([...pendingPrints]).then(()=>app.quit());return;}databaseClosed=true;closePrintWindow();cloudSync.stop();browserServer?.close();store?.close();});
}
