import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Printer,Minus,Plus} from 'lucide-react';
import {formatOrderPayment,money,type Job,type Order} from '../domain/model';
import {receiptHtml} from '../domain/receipt';

type Props={order:Order;jobs:Job[];kind:'counter'|'kitchen';copy?:boolean;admin:boolean;cloud?:boolean;select:(kind:'counter'|'kitchen',copy:boolean)=>void;print:(id:string)=>Promise<void>;review:(job:Job)=>void};
const labels:Record<Job['state'],string>={queued:'Ready to send',submitting:'Sending…',submitted:'Submitted to printer',failed:'Failed to send',unknown:'Check physical printer',preview:'Demo preview'};
function ReceiptPaper({order,kind,copy,zoom}:{order:Order;kind:'counter'|'kitchen';copy:boolean;zoom:number}){
 const host=useRef<HTMLDivElement>(null);
 const [paper,setPaper]=useState({fit:1,width:0,height:0});
 const html=useMemo(()=>receiptHtml(order,kind,copy),[order,kind,copy]);
 useLayoutEffect(()=>{
  const node=host.current!;
  const root=node.shadowRoot||node.attachShadow({mode:'open'});
  // Use the same escaped document as the printer, with isolated styles and no frame navigation.
  const document=new DOMParser().parseFromString(html,'text/html');
  const style=document.querySelector('style')!;
  style.textContent=style.textContent!.replace('body{',':host{color-scheme:light} .receipt-body{');
  const body=document.createElement('div');body.className='receipt-body';
  body.append(...document.body.childNodes);
  root.replaceChildren(style,body);
  const container=node.parentElement!.parentElement!;
  const resize=()=>{
   // Transforms never change these natural dimensions. Scrollbar appearance must
   // not alter the fitting target either, including when the user zooms in.
   const bounds=container.getBoundingClientRect();
   const width=node.offsetWidth,height=node.offsetHeight;
   const availableWidth=bounds.width-44,availableHeight=bounds.height-28;
   if(width&&height&&availableWidth>0&&availableHeight>0){
    const fit=Math.floor(Math.min(1.5,availableWidth/width,availableHeight/height)*1000)/1000;
    setPaper(old=>old.fit===fit&&old.width===width&&old.height===height?old:{fit,width,height});
   }
  };
  const observer=new ResizeObserver(resize);observer.observe(container);observer.observe(node);resize();
  return()=>observer.disconnect();
 },[html]);
 const scale=paper.fit*zoom;
 return <div className="receipt-paper-frame" style={{width:paper.width*scale,height:paper.height*scale}}><div ref={host} className="receipt-paper" role="document" aria-label={kind==='counter'?'Customer receipt preview':'Price-free kitchen ticket preview'} style={{width:`${order.settings.width}mm`,transform:`scale(${scale})`}}/></div>;
}
export function PrintPreview({order,jobs,kind='counter',copy=false,admin,cloud=false,select,print,review}:Props){
 const [zoom,setZoom]=useState(1),[busy,setBusy]=useState<string|null>(null),[error,setError]=useState('');const lock=useRef(false);
 const hasKitchen=jobs.some(j=>j.orderId===order.id&&j.kind==='kitchen');
 const activeKind=kind==='kitchen'&&hasKitchen?'kitchen':'counter';
 const queue=jobs.filter(j=>j.orderId===order.id&&(activeKind==='kitchen'?j.kind==='kitchen':j.kind==='counter'));
 async function retry(id:string){if(lock.current)return;lock.current=true;setBusy(id);setError('');try{await print(id);}catch(e){setError(e instanceof Error?e.message:'Could not submit print job');}finally{lock.current=false;setBusy(null);}}
 return <div className="print-preview-content">
  {hasKitchen&&<div className="document-tabs" role="tablist" aria-label="Document type"><button type="button" role="tab" aria-selected={activeKind==='counter'} className={activeKind==='counter'?'selected':''} onClick={()=>select('counter',copy)}>Customer bill</button><button type="button" role="tab" aria-selected={activeKind==='kitchen'} className={activeKind==='kitchen'?'selected':''} onClick={()=>select('kitchen',copy)}>KOT preview</button></div>}
  <div className="print-order-summary"><span>{order.type} · {order.type==='Dine-in'?'Table':'Token'} {order.token}</span>{order.type==='Dine-in'&&order.dailyToken?<span>Daily token {order.dailyToken}</span>:null}<span>{order.lines.reduce((sum,l)=>sum+l.qty,0)} {order.lines.reduce((sum,l)=>sum+l.qty,0)===1?'item':'items'}</span><span>{formatOrderPayment(order)} · {money(order.totals.total)}</span><span className={`badge ${order.state==='paid'?'good':'bad'}`}>{order.state}</span></div>
  <p className="print-mode-note">Each sale prints two copies of the same bill. Submitted means accepted by the print system. Check the paper before requesting another copy.</p>
  {order.state==='cancelled'&&<p className="print-cancelled-note">Cancelled order{order.reason?`: ${order.reason}`:'.'} Do not prepare this order.</p>}
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="document-workspace"><section className="document-pane" aria-label="Receipt preview"><div className="document-preview-toolbar"><div><b>{activeKind==='kitchen'?'Kitchen order (KOT)':'Customer bill'}</b><small>{order.settings.width} mm · {copy?'Reprint copy':'Original'}</small></div><div className="document-zoom"><button aria-label="Zoom out receipt" disabled={zoom<=.75} onClick={()=>setZoom(z=>Math.max(.75,z-.25))}><Minus size={18}/></button><button className="document-fit" onClick={()=>setZoom(1)} title="Fit the whole receipt">{zoom===1?'Fit':Math.round(zoom*100)+'%'}</button><button aria-label="Zoom in receipt" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.25))}><Plus size={18}/></button></div></div><div className="document-paper-scroll"><ReceiptPaper order={order} kind={activeKind} copy={copy} zoom={zoom}/></div><small className="document-screen-note">Zoom changes the screen preview only. Printed paper size stays the same.</small></section>
   <section className="document-queue" aria-label="Print queue"><h3>Print queue <span>{queue.length}</span></h3><p>Each bill copy has its own status and retry action.</p>{queue.map((job,index)=>{const retryable=job.state==='queued'||job.state==='failed',attention=job.state==='failed'||job.state==='unknown',statusText=busy===job.id?'Sending…':(cloud&&job.state==='queued'?'Queued for shop PC':labels[job.state]);return <article className={`document-job${attention?' needs-attention':''}`} key={job.id}><div className="document-job-heading"><b>{job.kind==='kitchen'?(job.copy?'KOT reprint':'Kitchen ticket'):(job.copy?'Bill reprint':'Bill copy '+(index+1))}</b><span>{job.copy?'COPY':'ORIGINAL'}</span></div><span className={`badge ${['submitted','preview'].includes(job.state)?'good':attention?'bad':''}`}>{statusText}</span><p className="document-printer"><Printer size={16}/>{job.printer||(cloud?'Shop desktop printer':'No printer assigned')}</p>{job.state==='unknown'&&<p className="document-job-warning">Output is uncertain. Check the printer before requesting a copy.</p>}{!job.printer&&<p className="document-job-warning">{cloud?'Prints automatically via the open Shop Desktop POS (assign printer in Desktop Settings if needed).':'Assign this printer in Settings before retrying.'}</p>}{job.reason&&<p className="document-job-reason">Copy reason: {job.reason}</p>}<div className="document-job-actions"><button onClick={()=>select(job.kind,job.copy)}>View {job.copy?'copy':'original'}</button><button disabled={!!busy||job.state==='submitting'||(!retryable&&!admin)} title={!retryable&&!admin?'Administrator access is required for reprints':undefined} onClick={()=>{if(retryable)void retry(job.id);else review(job);}}>{job.state==='submitting'?'Sending…':retryable?job.state==='queued'?'Send document':'Retry document':'Review & reprint'}</button></div>{job.attempts.length>0&&<details className="document-attempts"><summary>Submission history ({job.attempts.length})</summary><ol>{job.attempts.map((attempt,index)=>{const d=new Date(attempt.at);const ts=`${d.toLocaleDateString('en-IN')} ${d.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})}.${String(d.getMilliseconds()).padStart(3,'0')}`;return <li key={index}><time>{ts}</time><span>{attempt.outcome}</span></li>;})}</ol></details>}</article>;})}{!queue.length&&<p>No print jobs are recorded for this order.</p>}</section>
  </div>
 </div>;
}
