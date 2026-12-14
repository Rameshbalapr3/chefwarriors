import {useEffect,useRef,useState} from 'react';
import {Printer,RotateCcw,Save} from 'lucide-react';
import {resolveTaxMode,type DesktopStatus,type Settings,type TaxMode} from '../domain/model';
import {ResponsiveSelect} from './ResponsiveSelect';

export function SettingsForm({settings,cloud=false,desktopStatus,onSave,printers,test}:{settings:Settings;cloud?:boolean;desktopStatus?:DesktopStatus;onSave:(value:Settings)=>Promise<void>;printers:()=>Promise<string[]>;test:(kind:'counter'|'kitchen')=>Promise<string>}){
 const [draft,setDraft]=useState(settings),[saved,setSaved]=useState(settings),[devices,setDevices]=useState<string[]>([]),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('');
 const lock=useRef(false),initialPrinters=useRef(printers);
 const dirty=JSON.stringify(draft)!==JSON.stringify(saved);
 const desktopOnline=desktopStatus?.lastSeen?(Date.now()-Date.parse(desktopStatus.lastSeen)<60_000):false;
 const printerNames=[...new Set([...(cloud?(desktopStatus?.printers||[]):[]),...devices,draft.counter].filter(Boolean))];
 useEffect(()=>{if(!dirty&&JSON.stringify(settings)!==JSON.stringify(saved)){setDraft(settings);setSaved(settings);}},[settings,dirty,saved]);
 useEffect(()=>{if(cloud)return;let active=true;void initialPrinters.current().then(list=>{if(active)setDevices(list);}).catch(e=>{if(active)setError(String(e));});return()=>{active=false;};},[cloud]);
 function change<K extends keyof Settings>(key:K,value:Settings[K]){setDraft(current=>({...current,[key]:value}));setMessage('');}
 const taxMode=resolveTaxMode(draft);
 function changeTaxMode(nextMode:TaxMode){
  setDraft(current=>({...current,taxMode:nextMode,taxRate:nextMode==='none'?0:(current.taxRate>0?current.taxRate:5)}));
  setMessage('');
 }
 function changeTaxRate(value:number){
  const rate=Number.isFinite(value)?value:0;
  setDraft(current=>({...current,taxRate:rate,taxMode:rate<=0?'none':(current.taxMode==='inclusive'?'inclusive':'exclusive')}));
  setMessage('');
 }
 const taxExampleRate=taxMode==='none'?0:draft.taxRate;
 const taxExampleTax=Math.round(10000*taxExampleRate/100)/100;
 const taxExampleHint=taxMode==='none'
  ?'No tax: ₹100 item → Total ₹100'
  :taxMode==='inclusive'
   ?`Inclusive (${taxExampleRate}%): ₹100 item → Subtotal ₹${(100-taxExampleTax).toFixed(taxExampleTax%1?2:0)} + GST ₹${taxExampleTax.toFixed(taxExampleTax%1?2:0)} → Total ₹100`
   :`Exclusive (${taxExampleRate}%): ₹100 item + GST ₹${taxExampleTax.toFixed(taxExampleTax%1?2:0)} → Total ₹${(100+taxExampleTax).toFixed(taxExampleTax%1?2:0)}`;
 async function run(name:string,action:()=>Promise<string>){if(lock.current)return;lock.current=true;setBusy(name);setError('');setMessage('');try{setMessage(await action());}catch(e){setError(e instanceof Error?e.message:'Operation failed');}finally{lock.current=false;setBusy('');}}

 return <form className="settings-pos" onSubmit={e=>{e.preventDefault();void run('save',async()=>{await onSave(draft);setSaved({...draft});return 'Settings saved.';});}}>
  <fieldset disabled={!!busy} className="settings-pos-grid">
   <section className="settings-card">
    <h2>Shop & bill</h2>
    <div className="settings-grid">
     <label>Restaurant name<input value={draft.shop} required maxLength={80} onChange={e=>change('shop',e.target.value)}/></label>
     <label>Phone<input type="tel" value={draft.phone} maxLength={30} onChange={e=>change('phone',e.target.value)}/></label>
     <label>GSTIN (optional)<input value={draft.gstin||''} maxLength={30} placeholder="Printed on bills when set" onChange={e=>change('gstin',e.target.value)}/></label>
     <label className="settings-span">Address<textarea value={draft.address} maxLength={200} rows={2} onChange={e=>change('address',e.target.value)}/></label>
     <label>Paper width<ResponsiveSelect value={draft.width} onChange={value=>change('width',value as Settings['width'])} options={[{value:'80',label:'80 mm (3-inch)'},{value:'58',label:'58 mm (2-inch)'}]}/></label>
     <label>Tax mode<ResponsiveSelect value={taxMode} onChange={value=>changeTaxMode(value as TaxMode)} options={[{value:'none',label:'No tax (0%)'},{value:'exclusive',label:'Exclusive GST (add on top)'},{value:'inclusive',label:'Inclusive GST (included in price)'}]}/></label>
     <label>Tax %<input type="number" value={taxMode==='none'?0:draft.taxRate} min="0" max="100" step="0.01" required onChange={e=>changeTaxRate(Number(e.target.value))}/></label>
     <label>Rounding<ResponsiveSelect value={draft.rounding} onChange={value=>change('rounding',value as Settings['rounding'])} options={[{value:'paise',label:'Nearest paise'},{value:'rupee',label:'Nearest rupee'}]}/></label>
     <p className="settings-note settings-span">{taxExampleHint}</p>
     <label className="checkbox settings-span"><input type="checkbox" checked={!!draft.enableKOT} onChange={e=>change('enableKOT',e.target.checked)}/>Print Kitchen Ticket (KOT) automatically on new bills</label>
    </div>
   </section>

   <section className="settings-card">
    <div className="settings-card-head">
     <h2>Bill printer</h2>
     <button type="button" onClick={()=>void run('refresh',async()=>{const list=await printers();setDevices(list);return list.length?`Found ${list.length} printer(s) from Shop PC.`:'No printers synced from Shop Desktop yet.';})}><RotateCcw size={18}/>{busy==='refresh'?'…':'Refresh'}</button>
    </div>
    {cloud&&<p className="settings-note">{desktopOnline?`Shop PC Online (${desktopStatus!.hostname}) · ${printerNames.length} printer(s)`:desktopStatus?`Shop PC Offline (${desktopStatus.hostname}) — open Chef Warriors POS on Shop PC`:'Shop Desktop POS not linked to Cloud yet — connect Cloud sync on Shop PC Settings.'}</p>}
    <div className="settings-grid settings-printer-row">
     <label className="settings-span">Printer
      <ResponsiveSelect searchable value={draft.counter} placeholder="Not assigned" onChange={value=>change('counter',value)} options={[{value:'',label:'Not assigned'},...printerNames.map(name=>({value:name,label:name}))]}/>
     </label>
     <button type="button" className="settings-test" disabled={dirty||!saved.counter||!!busy||(cloud&&!desktopOnline)} onClick={()=>void run('counter',()=>test('counter'))}>
      <Printer size={18}/>{busy==='counter'?'Sending…':'Test print'}
     </button>
    </div>
    <p className="settings-note">{dirty?'Save first, then test.':saved.counter?(cloud?(desktopOnline?`Printing to ${saved.counter} via ${desktopStatus!.hostname} · 2 copies per sale`:`Assigned to ${saved.counter} (open Shop Desktop POS to print)`):`Printing to ${saved.counter} · 2 copies per sale`):'Choose a printer, save, then test.'}</p>
   </section>
  </fieldset>

  <div className="settings-actions">
   <span role="status">{busy?'Working…':error?error:message?message:dirty?'Unsaved changes':'All changes saved'}</span>
   <div>
    <button type="button" disabled={!dirty||!!busy} onClick={()=>{setDraft({...saved});setError('');setMessage('');}}>Discard</button>
    <button className="primary" disabled={!dirty||!!busy}><Save size={18}/>{busy==='save'?'Saving…':'Save'}</button>
   </div>
  </div>
 </form>;
}
