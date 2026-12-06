import {useEffect,useState} from 'react';
import type {DesktopStatus} from '../domain/model';
import type {CloudSyncStatus,Result,Services} from '../contracts/services';

type Props={
 api:Services;
 cloud:boolean;
 desktopStatus?:DesktopStatus;
 unwrap:<T>(promise:Promise<Result<T>>)=>Promise<T>;
 act:(fn:()=>Promise<unknown>,message?:string)=>Promise<void>;
};

export function CloudSyncCard({api,cloud,desktopStatus,unwrap,act}:Props){
 const [status,setStatus]=useState<CloudSyncStatus|null>(null);
 const [editing,setEditing]=useState(false);
 const [url,setUrl]=useState('');
 const [serviceKey,setServiceKey]=useState('');
 const [shopId,setShopId]=useState('default');
 const [busy,setBusy]=useState(false);
 const [localError,setLocalError]=useState('');

 useEffect(()=>{
  if(cloud||!api.getCloudSyncStatus)return;
  let alive=true;
  void unwrap(api.getCloudSyncStatus()).then(next=>{
   if(!alive)return;
   setStatus(next);
   if(next.url)setUrl(next.url);
   if(next.shopId)setShopId(next.shopId);
  }).catch(()=>{/* optional on mock desktop */});
  return()=>{alive=false;};
 },[api,cloud,unwrap]);

 function applyQuickJson(raw:string){
  try{
   const parsed=JSON.parse(raw.replace(/^\uFEFF/,'').trim()) as {url?:string;serviceKey?:string;shopId?:string};
   if(parsed.url)setUrl(parsed.url);
   if(parsed.serviceKey)setServiceKey(parsed.serviceKey);
   if(parsed.shopId)setShopId(parsed.shopId);
   setLocalError('');
  }catch{/* wait until valid JSON or fields typed manually */}
 }

 async function connect(e:React.FormEvent){
  e.preventDefault();
  if(busy||!api.connectCloudSync)return;
  setBusy(true);
  setLocalError('');
  try{
   await act(async()=>{
    const next=await unwrap(api.connectCloudSync!({url,serviceKey,shopId}));
    setStatus(next);
    setServiceKey('');
    setEditing(false);
   },'Cloud sync connected');
  }catch(err){
   setLocalError(err instanceof Error?err.message:'Could not connect cloud sync');
  }finally{
   setBusy(false);
  }
 }

 const online=desktopStatus?.lastSeen?(Date.now()-Date.parse(desktopStatus.lastSeen)<60_000):false;
 if(cloud){
  return (
   <section className="settings-card">
    <h2>Shop Desktop Link</h2>
    <p className="settings-note">
     {desktopStatus
      ?(online
       ?`Connected: ${desktopStatus.hostname} · ${desktopStatus.printers.length} printer(s) synced`
       :`Offline: ${desktopStatus.hostname} (last seen ${new Date(desktopStatus.lastSeen).toLocaleString('en-IN')})`)
      :'No Shop Desktop POS has connected to this Cloud workspace yet.'}
    </p>
    {desktopStatus?.printers?.length?<p className="settings-note">Available printers: {desktopStatus.printers.join(', ')}</p>:null}
   </section>
  );
 }

 return (
  <section className="settings-card">
   <h2>Cloud sync &amp; web print</h2>
   <p className="settings-note">
    {status?.connected
     ?`Connected (${status.desktopName||'Shop PC'} · Shop: ${status.shopId})${status.lastPushAt?` · Synced ${new Date(status.lastPushAt).toLocaleTimeString('en-IN')}`:''}`
     :'Not connected to Cloud yet. Connect once on the Shop PC so phones and web browsers can print here.'}
   </p>
   {localError&&<p className="error" role="alert">{localError}</p>}
   {editing?(
    <form className="settings-grid" onSubmit={e=>void connect(e)}>
     <label className="settings-span">Quick paste (`supabase.json` contents)
      <textarea rows={2} placeholder='{"url":"https://...supabase.co","serviceKey":"...","shopId":"default"}' onChange={e=>applyQuickJson(e.target.value)}/>
     </label>
     <label className="settings-span">Supabase URL
      <input type="url" required value={url} placeholder="https://your-project.supabase.co" onChange={e=>setUrl(e.target.value)}/>
     </label>
     <label className="settings-span">Service role / secret key
      <input type="password" required value={serviceKey} placeholder="Paste Supabase secret key" onChange={e=>setServiceKey(e.target.value)}/>
     </label>
     <label>Shop ID
      <input value={shopId} maxLength={80} onChange={e=>setShopId(e.target.value)}/>
     </label>
     <div className="settings-extra-actions settings-span">
      <button type="submit" className="primary" disabled={busy}>{busy?'Connecting…':'Connect & sync now'}</button>
      <button type="button" disabled={busy} onClick={()=>{setEditing(false);setLocalError('');}}>Cancel</button>
     </div>
    </form>
   ):(
    <div className="settings-extra-actions">
     <button type="button" className={status?.connected?undefined:'primary'} disabled={!api.connectCloudSync} onClick={()=>setEditing(true)}>
      {status?.connected?'Update cloud link':'Connect cloud sync'}
     </button>
    </div>
   )}
  </section>
 );
}
