import {memo,useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Search,House,UtensilsCrossed,ReceiptText,ChartNoAxesCombined,Settings as SettingsIcon,ChefHat,Plus,Minus,Trash2,Printer,Wallet,Smartphone,CreditCard,ShoppingBag,Check,ChevronRight,X,Download,RotateCcw,LogOut,ShieldCheck,Clock,SlidersHorizontal,PackageCheck,HandCoins,Eye,EyeOff,Info} from 'lucide-react';
import {calculate,formatBillNumber,formatOrderPayment,money,nextDailyToken,resolveTaxMode,type State,type Session,type Checkout,type Order,type Item,type Settings,type PaymentSplit} from '../domain/model';
import {PrintPreview} from './PrintPreview';
import {BillingDashboard} from './BillingDashboard';
import {OrderHistory} from './OrderHistory';
import {AmendOrderModal} from './AmendOrderModal';
import {SplitPaymentModal} from './SplitPaymentModal';
import {SalesReports} from './SalesReports';
import {Expenses} from './Expenses';
import {SettingsForm} from './SettingsForm';
import {AppUpdateCard} from './AppUpdateCard';
import {CloudSyncCard} from './CloudSyncCard';
import {StaffAccountsCard,AuditLogCard} from './StaffAndAudit';
import {ResponsiveSelect} from './ResponsiveSelect';
import {browserServices} from '../adapters/browser/services';
import {TAGLINE} from '../domain/catalog';
import type {Result} from '../contracts/services';
import {version as APP_VERSION} from '../../package.json';
const api=window.pos||browserServices();
const cloudWeb=import.meta.env.VITE_POS_CLOUD==='true';
const nav=[['Billing',House],['Menu / Products',UtensilsCrossed],['Orders',ReceiptText],['Sales Reports',ChartNoAxesCombined],['Expenses',HandCoins],['Settings',SettingsIcon]] as const;
const PAGE_HASH:Record<string,string>={'Billing':'#billing','Menu / Products':'#menu','Orders':'#orders','Sales Reports':'#reports','Expenses':'#expenses','Settings':'#settings'};
const HASH_PAGE=Object.fromEntries(Object.entries(PAGE_HASH).map(([p,h])=>[h,p]));
function pageFromHash(){
 if(typeof window==='undefined')return 'Billing';
 return HASH_PAGE[window.location.hash.toLowerCase()]||'Billing';
}
const date=(s:string)=>new Date(s).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
export function App(){
 const [state,setState]=useState<State|null>(null),[session,setSession]=useState<Session|null>(null),[setup,setSetup]=useState(false),[page,setPageState]=useState(pageFromHash),[error,setError]=useState(''),[toast,setToast]=useState(''),[search,setSearch]=useState(''),[category,setCategory]=useState('All'),[navExpanded,setNavExpanded]=useState(()=>typeof window!=='undefined'?window.innerWidth>1400:true),[cart,setCart]=useState<Checkout['lines']>([]),[discount,setDiscount]=useState('0'),[tenderedInput,setTenderedInput]=useState(''),[type,setType]=useState<Checkout['type']>('Takeaway'),[token,setToken]=useState('01'),[payment,setPayment]=useState<Checkout['payment']>('Cash'),[splitPayments,setSplitPayments]=useState<PaymentSplit[]>([]),[splitCashTendered,setSplitCashTendered]=useState<number|undefined>(undefined),[splitOpen,setSplitOpen]=useState(false),[saving,setSaving]=useState(false),[preview,setPreview]=useState<{order:Order;kind:'counter'|'kitchen';copy?:boolean}|null>(null),[editing,setEditing]=useState<Item|null>(null),[categoryModal,setCategoryModal]=useState(false),[reason,setReason]=useState<{title:string;hint?:string;skipRefresh?:boolean;action:(reason:string)=>Promise<void>}|null>(null),[reasonText,setReasonText]=useState(''),[reasonError,setReasonError]=useState(''),[historySearch,setHistorySearch]=useState('');
 function setPage(next:string){const target=PAGE_HASH[next]?next:'Billing';setPageState(target);if(typeof window!=='undefined'){const hash=PAGE_HASH[target];if(window.location.hash!==hash)window.location.hash=hash;}}
 function openReason(next:NonNullable<typeof reason>){setReasonText('');setReasonError('');setReason(next);}
 const [showPassword,setShowPassword]=useState(false);
 const workspaceRef=useRef<HTMLElement>(null);
 const adjustmentsRef=useRef<HTMLDetailsElement>(null);
 const [mobilePane,setMobilePane]=useState<'menu'|'order'>('menu');
 const [connection,setConnection]=useState<'loading'|'ready'|'failed'>('loading');
 const [availability,setAvailability]=useState<'all'|'available'|'sold-out'>('all'),[menuSort,setMenuSort]=useState('menu'),[availabilityBusy,setAvailabilityBusy]=useState<string|null>(null);
 const availabilityLock=useRef(false);
 const [choosing,setChoosing]=useState<Item|null>(null);
 const [inspecting,setInspecting]=useState<Item|null>(null);
 const [amending,setAmending]=useState<Order|null>(null);
 const key=useRef(crypto.randomUUID()),busy=useRef(false);
 async function unwrap<T>(promise:Promise<Result<T>>):Promise<T>{const r=await promise;if(!r.ok){if(r.kind==='unauthorized'&&r.error.includes('Sign in')){setSession(null);setState(null);}throw Error(r.error);}return r.data;}
 async function refresh(){try{setState(await unwrap(api.state()));}catch(e){setError(String(e));}}
 async function act(fn:()=>Promise<unknown>,message='Saved',skipRefresh=false){try{setError('');await fn();if(!skipRefresh)await refresh();setToast(message);}catch(e){setError(e instanceof Error?e.message:String(e));}}
 async function connect(){setConnection('loading');setError('');try{const auth=await unwrap(api.authStatus());setSession(auth.session);setSetup(auth.setup);setConnection('ready');if(auth.session)await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));setConnection('failed');}}
 useEffect(()=>{void connect();},[]);
 useEffect(()=>{if(!session)return;const update=()=>{if(document.visibilityState==='visible'&&!busy.current)void refresh();};window.addEventListener('focus',update);/* Refresh every 1s while printing, 2s on Expenses, 5s on Desktop/local server, 10s on Cloud Web. */const timer=setInterval(update,state?.jobs.some(j=>j.state==='queued'||j.state==='submitting')?1000:page==='Expenses'?2000:!cloudWeb?5000:10000);return()=>{window.removeEventListener('focus',update);clearInterval(timer);};},[session?.username,state?.jobs.some(j=>j.state==='queued'||j.state==='submitting'),page,cloudWeb]);
 useEffect(()=>{if(toast){const t=setTimeout(()=>setToast(''),4500);return()=>clearTimeout(t);}},[toast]);
 useEffect(()=>{const onHash=()=>setPageState(pageFromHash());window.addEventListener('hashchange',onHash);return()=>window.removeEventListener('hashchange',onHash);},[]);
 useEffect(()=>{if(session?.role==='cashier'&&page!=='Billing'&&page!=='Orders'&&page!=='Menu / Products')setPage('Billing');},[session?.role,page]);
 useEffect(()=>{workspaceRef.current?.scrollTo({top:0});window.scrollTo(0,0);},[page]);
 async function toggleAvailability(item:Item){if(availabilityLock.current)return;availabilityLock.current=true;setAvailabilityBusy(item.id);try{await act(()=>unwrap(api.saveItem({...item,available:!item.available})),`${item.name} marked ${item.available?'sold out':'available'}`);}finally{availabilityLock.current=false;setAvailabilityBusy(null);}}
 function changed(){key.current=crypto.randomUUID();}
 function add(item:Item,choices?:Record<string,string>){if(!item.available)return;if(item.options?.length&&!choices){setChoosing(item);return;}changed();const signature=JSON.stringify(choices||{});setCart(c=>{const old=c.find(l=>l.id===item.id&&JSON.stringify(l.choices||{})===signature);return old?c.map(l=>l.lineId===old.lineId?{...l,qty:Math.min(999,l.qty+1)}:l):[...c,{id:item.id,lineId:crypto.randomUUID(),choices:choices||{},qty:1,notes:''}];});}
 function qty(lineId:string|undefined,delta:number){changed();setCart(c=>c.map(l=>l.lineId===lineId?{...l,qty:Math.max(0,Math.min(999,l.qty+delta))}:l).filter(l=>l.qty>0));}
 const lines=cart.map(l=>({...state?.items.find(i=>i.id===l.id)!,...l}));
 const baseSubtotal=lines.reduce((sum,l)=>sum+(Number.isSafeInteger(l.price)?l.price:0)*l.qty,0);
 let total={subtotal:baseSubtotal,discount:0,tax:0,rounding:0,total:baseSubtotal};let totalError='';
 const taxMode=state?resolveTaxMode(state.settings):'none';
 try{total=calculate(lines,Math.round(Number(discount)*100),state?.settings.taxRate||0,state?.settings.rounding||'paise',taxMode);}catch(e){totalError=(e as Error).message;}
 const tenderedPaise=payment==='Cash'&&tenderedInput.trim()!==''?Math.round(Number(tenderedInput)*100):total.total;
 const cashError=payment==='Cash'&&tenderedInput.trim()!==''&&(!Number.isFinite(tenderedPaise)||tenderedPaise<total.total)?`Cash received must be at least ${money(total.total)}`:'';
 const cashChange=payment==='Cash'&&!cashError&&tenderedPaise>total.total?tenderedPaise-total.total:0;
 const splitCashPart=payment==='Split'?splitPayments.find(p=>p.method==='Cash'):undefined;
 const splitSum=splitPayments.reduce((sum,p)=>sum+p.amount,0);
 const splitError=payment==='Split'&&(splitPayments.length<2||splitSum!==total.total)?`Split total must equal ${money(total.total)} — click Edit split`:'';
 async function checkout(){if(busy.current)return;busy.current=true;setSaving(true);try{setError('');if(totalError)throw Error(totalError);if(cashError)throw Error(cashError);if(splitError)throw Error(splitError);const orderToken=type==='Dine-in'?token:String(nextDailyToken(state?.orders||[]));const splitTendered=splitCashPart?(splitCashTendered??splitCashPart.amount):total.total;const order=await unwrap(api.checkout({key:key.current,lines:cart,discount:Math.round(Number(discount)*100),type,token:orderToken,payment,...(payment==='Split'?{payments:splitPayments}:{}),tendered:payment==='Split'?splitTendered:payment==='Cash'?tenderedPaise:total.total}));setState(current=>{if(!current)return current;const seq=Number(order.reference.match(/-(\d+)$/)?.[1]||0);const hasJobs=current.jobs.some(j=>j.orderId===order.id);const queuedJobs=hasJobs?[]:[{id:`pending-${order.id}-1`,orderId:order.id,kind:'counter' as const,state:'queued' as const,printer:current.settings.counter,copy:false,reason:'',attempts:[]},{id:`pending-${order.id}-2`,orderId:order.id,kind:'counter' as const,state:'queued' as const,printer:current.settings.counter,copy:false,reason:'',attempts:[]},...(current.settings.enableKOT?[{id:`pending-${order.id}-k`,orderId:order.id,kind:'kitchen' as const,state:'queued' as const,printer:current.settings.sharedPrinter?current.settings.counter:(current.settings.kitchen||current.settings.counter),copy:false,reason:'',attempts:[]}]:[])];return {...current,orders:[order,...current.orders.filter(o=>o.id!==order.id)],jobs:hasJobs?current.jobs:[...current.jobs,...queuedJobs],sequence:Math.max(current.sequence,seq||current.sequence)};});setCart([]);setDiscount('0');setTenderedInput('');setType('Takeaway');setToken('01');setPayment('Cash');setSplitPayments([]);setSplitCashTendered(undefined);setSearch('');if(adjustmentsRef.current)adjustmentsRef.current.open=false;changed();setToast('Order saved. Two bill copies will print.');setTimeout(()=>{if(!busy.current)void refresh();},350);}catch(e){setError((e as Error).message);}finally{busy.current=false;setSaving(false);}}
 const addRef=useRef(add);addRef.current=add;
 const onAddMenuItem=useCallback((item:Item)=>addRef.current(item),[]);
 const onInspectMenuItem=useCallback((item:Item)=>setInspecting(item),[]);
 const filtered=useMemo(()=>(state?.items||[]).filter(i=>(category==='All'||i.category===category)&&i.name.toLowerCase().includes(search.toLowerCase())),[state?.items,category,search]);

 const admin=session?.role==='admin';
 const menu=admin?nav:nav.filter(([name])=>name==='Billing'||name==='Menu / Products'||name==='Orders');
 if(connection!=='ready')return <main className="login"><section className="panel login-card"><h1>{connection==='loading'?'Connecting to POS…':(cloudWeb?'Cloud POS is offline':'Local POS is offline')}</h1><p>{connection==='loading'?(cloudWeb?'Connecting to your cloud POS…':'Connecting to your real local database.'):(cloudWeb?'Check the Vercel deployment and Supabase settings, then retry.':'Keep the updated Chef Warriors desktop app running on this machine. The browser uses its database and printers.')}</p>{error&&<p className="error" role="alert">{error}</p>}{connection==='failed'&&<button className="primary" onClick={()=>void connect()}>Retry connection</button>}{!cloudWeb&&<small>Browser address: http://127.0.0.1:17373</small>}</section></main>;
 if(!session)return <div className="login"><div className="panel login-card"><div className="client-logo login-logo" role="img" aria-label="The Chef Warriors logo"/><h1>The Chef Warriors</h1><small>{TAGLINE}</small><p>{setup?'Create your local administrator account':'Welcome back. Sign in to your counter.'}</p><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void act(async()=>{setSession(await unwrap(api.login(String(f.get('username')),String(f.get('password')),setup)));setSetup(false);},'Signed in');}}><label>Username<input name="username" required autoComplete="username" minLength={3}/></label><label>Password<div className="login-pass-wrap"><input name="password" type={showPassword?'text':'password'} required minLength={12} autoComplete={setup?'new-password':'current-password'}/><button type="button" className="login-pass-toggle" aria-label={showPassword?'Hide password':'Show password'} onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff size={18}/>:<Eye size={18}/>}</button></div></label><button className="primary">{setup?'Create admin account':'Sign in'}</button></form>{error&&<p role="alert" className="error">{error}</p>}<small>{cloudWeb?'Cloud account · Synced with desktop POS':'Local account · Works without internet'}</small></div></div>;
 if(!state)return <main className="login"><p>{error||'Loading your counter…'}</p><button onClick={()=>void refresh()}>Try again</button></main>;
 const nextToken=nextDailyToken(state.orders);
 const latestOrder=state.orders.find(o=>o.state==='paid');
 const latestJobs=latestOrder?state.jobs.filter(job=>job.orderId===latestOrder.id&&job.kind==='counter'):[];
 const printLabels={queued:'Queued',submitting:'Sending',submitted:'Submitted',failed:'Failed',unknown:'Check printer',preview:'Demo preview'};
 const menuCounts={all:filtered.length,available:filtered.filter(i=>i.available).length,'sold-out':filtered.filter(i=>!i.available).length};
 const managedItems=filtered.filter(i=>availability==='all'||(availability==='available'?i.available:!i.available));
 if(menuSort==='name')managedItems.sort((a,b)=>a.name.localeCompare(b.name));
 if(menuSort==='price-low')managedItems.sort((a,b)=>a.price-b.price);
 if(menuSort==='price-high')managedItems.sort((a,b)=>b.price-a.price);


 return <div className={`shell${navExpanded?' nav-expanded':''}${page==='Billing'?' billing-shell':''}`}><header className="topbar"><div className="brand"><div className="client-logo" role="img" aria-label="The Chef Warriors logo"/><div><strong>The Chef <em>Warriors</em></strong><small>{TAGLINE}</small></div></div><div className="search"><Search size={19}/><input aria-label={page==='Orders'?'Search orders':'Search menu items'} placeholder={page==='Orders'?'Search invoice or token…':(page==='Billing'||page==='Menu / Products'?'Search menu items…':'Jump to menu search…')} value={page==='Orders'?historySearch:search} onChange={e=>{const value=e.target.value;if(page==='Orders'){setHistorySearch(value);return;}setSearch(value);if(page!=='Menu / Products'){setCategory('All');if(page!=='Billing')setPage('Billing');}}} onKeyDown={e=>{if(e.key==='Escape'){if(page==='Orders'&&historySearch){e.preventDefault();setHistorySearch('');}else if(page!=='Orders'&&search){e.preventDefault();setSearch('');}return;}if(e.key==='Enter'&&page==='Billing'&&search.trim()){const match=filtered.find(i=>i.available);if(match){e.preventDefault();add(match);setSearch('');}}}}/><kbd>⌕</kbd></div><div className="header-date"><Clock size={17}/>{new Date().toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'})}<span className="header-time">{new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}</span></div><div className="profile"><span className="avatar"><ChefHat size={21}/></span><div><b>{session.username}</b><small>{admin?'Administrator':'Restaurant staff'}</small></div>{admin&&<button title="Settings" aria-label="Open settings" onClick={()=>setPage('Settings')}><SettingsIcon size={19}/></button>}</div></header>
 <aside className="sidebar" aria-label="Main navigation"><button className="nav-toggle" aria-label={navExpanded?'Collapse navigation':'Expand navigation'} title={navExpanded?'Collapse navigation':'Expand navigation'} aria-expanded={navExpanded} onClick={()=>setNavExpanded(value=>!value)}><ChevronRight size={18}/></button><div><small className="nav-label">WORKSPACE</small><nav>{menu.map(([name,Icon])=><button key={name} className={page===name?'active':''} aria-label={name} title={name} onClick={()=>{setPage(name);setSearch('');setCategory('All');}}><Icon size={21}/><span aria-hidden="true">{name}</span>{page===name&&<ChevronRight size={16}/>}</button>)}</nav></div><div className="modebar"><span><span className="status-dot"/>{api.mode==='browser'?(cloudWeb?`CLOUD WEB · ${state.desktopStatus?.lastSeen&&(Date.now()-Date.parse(state.desktopStatus.lastSeen)<60_000)?'POS ONLINE':'POS OFFLINE'}`:'LOCAL SERVER'):'LOCAL DESKTOP'}</span><p className="app-version" title={`Chef Warriors POS v${APP_VERSION}`}>v{APP_VERSION}</p><button title="Sign out" onClick={()=>void act(async()=>{await unwrap(api.logout());setSession(null);setState(null);},'Signed out',true)}><LogOut size={14}/>Sign out</button></div></aside>
 <main ref={workspaceRef} className="workspace" data-mobile-pane={mobilePane}>
 {error&&<div role="alert" className="error banner">{error}<button aria-label="Dismiss error" onClick={()=>setError('')}><X size={18}/></button></div>}
 {page==='Billing'?<><div className="mobile-billing-tabs" aria-label="Billing view"><button className={mobilePane==='menu'?'selected':''} aria-pressed={mobilePane==='menu'} onClick={()=>setMobilePane('menu')}>Menu</button><button className={mobilePane==='order'?'selected':''} aria-pressed={mobilePane==='order'} onClick={()=>setMobilePane('order')}>Order ({cart.reduce((sum,line)=>sum+line.qty,0)}) · {money(total.total)}</button></div><div className="billing-layout"><section className="menu-area">
 <div className="section-heading"><div><small>YOUR MENU</small><h1>Add items to bill</h1></div><span className="muted">{filtered.length} items</span></div>
 <div className="categories billing-categories" aria-label="Menu categories">{['All',...state.categories].map(c=><button aria-pressed={category===c} className={category===c?'selected':''} key={c} onClick={()=>setCategory(c)}>{c==='All'?'All items':c}</button>)}</div>
 <div className="menu-products-scroll">
 <BillingProductGrid items={filtered} onAdd={onAddMenuItem} onInspect={onInspectMenuItem}/>
 {!filtered.length&&<div className="empty"><Search/><h3>No menu items found</h3><p>Try a different name or category.</p></div>}
 </div>
 {latestOrder&&<div className="billing-print-status" aria-label="Latest order print status"><div className="print-status-title"><Printer size={15}/><b>{formatBillNumber(latestOrder.reference)}</b><button onClick={()=>setPreview({order:latestOrder,kind:'counter'})}>View / retry</button></div><div className="print-status-jobs">{(()=>{const job=latestJobs.slice(-1)[0];const attention=latestJobs.some(j=>['failed','unknown'].includes(j.state));return <span className={attention?'print-needs-attention':''}>Bill ×{Math.max(latestJobs.length,1)}: <b>{job?printLabels[job.state]:'No job'}</b></span>;})()}</div><small>Submitted means sent to the print system; check paper output.</small></div>}
 </section>
 <section className="order-panel panel"><div className="order-scroll"><div className="order-heading"><h2>Current Order <span>{cart.reduce((s,l)=>s+l.qty,0)}</span></h2><button className="danger text-button" disabled={!cart.length} onClick={()=>{setCart([]);if(payment==='Split'){setPayment('Cash');setSplitPayments([]);setSplitCashTendered(undefined);}changed();}}>Clear all</button></div><div className="order-details"><div className="segmented">{(['Takeaway','Dine-in'] as const).map(t=><button key={t} className={type===t?'selected':''} onClick={()=>{setType(t);changed();}}>{t}</button>)}</div><label className="token"><span>{type==='Dine-in'?'Table':'Token'}</span>{type==='Dine-in'?<input aria-label="Table or token" value={token} maxLength={40} onChange={e=>{setToken(e.target.value);changed();}}/>:<input aria-label="Today's token" value={String(nextToken)} readOnly title="Resets to 1 every day"/>}</label></div>
 <div className="cart-head"><span>Item</span><span>Qty</span><span>Price</span><span>Total</span><span/></div><div className="cart-items">{lines.length?lines.map(l=><div className="cart-item" key={l.lineId}><div className="cart-item-top"><b>{l.name}</b><button className="icon-button danger" aria-label={`Remove ${l.name}`} onClick={()=>{setCart(c=>c.filter(x=>x.lineId!==l.lineId));changed();}}><Trash2 size={16}/></button></div>{Object.values(l.choices||{}).length>0&&<p className="cart-choices">{Object.values(l.choices||{}).join(' · ')}</p>}<div className="cart-item-bottom"><small>{money(l.price)} each</small><div className="stepper"><button aria-label={`Decrease ${l.name}`} onClick={()=>qty(l.lineId,-1)}><Minus size={13}/></button><b>{l.qty}</b><button aria-label={`Increase ${l.name}`} onClick={()=>qty(l.lineId,1)} disabled={l.qty>=999}><Plus size={13}/></button></div><strong>{money(l.price*l.qty)}</strong></div><details className="cart-note"><summary>Add item note</summary><input className="note-input" placeholder="e.g. no onions" aria-label={`Notes for ${l.name}`} maxLength={300} value={l.notes} onChange={e=>{setCart(c=>c.map(x=>x.lineId===l.lineId?{...x,notes:e.target.value}:x));changed();}}/></details></div>):<div className="empty cart-empty"><UtensilsCrossed size={27}/><h3>Start a new bill</h3><p>Choose menu items to add them here.</p></div>}</div></div>
 <div className="checkout-actions"><details ref={adjustmentsRef} className="order-adjustments"><summary>Discount and tax details</summary><div className="adjustment-rows"><div className="adjustment-head"><b>Discount, tax &amp; cash</b><button type="button" className="text-button" onClick={()=>{if(adjustmentsRef.current)adjustmentsRef.current.open=false;}}>Done</button></div><div className="total-row"><span>Subtotal</span><b>{money(total.subtotal)}</b></div><div className="total-row"><label htmlFor="discount">Discount ₹</label><input id="discount" type="number" min="0" step="0.01" value={discount} onChange={e=>{setDiscount(e.target.value);changed();}}/></div><div className="total-row"><span>Tax {taxMode!=='none'&&state.settings.taxRate?`(${state.settings.taxRate}%${taxMode==='inclusive'?' incl.':''})`:'(disabled)'}</span><b>{money(total.tax)}</b></div>{total.rounding!==0&&<div className="total-row"><span>Rounding</span><b>{money(total.rounding)}</b></div>}{payment==='Cash'&&<><div className="total-row"><label htmlFor="cash-tendered">Cash received ₹</label><input id="cash-tendered" type="number" min="0" step="0.01" placeholder={String(total.total/100)} value={tenderedInput} onChange={e=>{setTenderedInput(e.target.value);changed();}}/></div>{cashChange>0&&<div className="total-row"><span>Change to return</span><b className="accent">{money(cashChange)}</b></div>}</>}</div></details><div className="grand-total"><span>Grand Total</span><strong>{money(total.total)}</strong></div><div className="payment-label"><span>Payment</span><button type="button" className={`split-toggle${payment==='Split'?' selected':''}`} disabled={!cart.length||total.total<=0} onClick={()=>setSplitOpen(true)}>{payment==='Split'?'Edit split':'Split'}</button></div><div className="payments">{([['Cash',Wallet],['UPI',Smartphone],['Card',CreditCard],['Online App',ShoppingBag]] as const).map(([p,Icon])=><button className={payment===p?'selected':''} key={p} onClick={()=>{setPayment(p);setSplitPayments([]);setSplitCashTendered(undefined);if(p!=='Cash')setTenderedInput('');changed();}}><Icon size={18}/>{p}</button>)}</div>{payment==='Split'&&splitPayments.length>=2&&<div className="split-summary"><span>{formatOrderPayment({payment:'Split',payments:splitPayments})}</span>{splitCashPart&&splitCashTendered&&splitCashTendered>splitCashPart.amount?<small>Change {money(splitCashTendered-splitCashPart.amount)}</small>:null}</div>}<button className="primary checkout-button" disabled={!cart.length||saving||!!totalError||!!cashError||!!splitError} onClick={()=>void checkout()}><Printer size={20}/>{saving?'Saving order…':'Save & Print Bill'}</button>{(totalError||cashError||splitError)&&<small className="danger">{totalError||cashError||splitError}</small>}</div></section></div><BillingDashboard state={state} admin={admin} navigate={setPage}/></>:
 page==='Menu / Products'?<section className="menu-management">
  <div className="menu-hero">
   <div className="menu-hero-top">
    <h1>Menu</h1>
    <span className="menu-count-pill" role="status">{managedItems.length} products</span>
    <div className="menu-hero-actions">
     {admin&&<button type="button" onClick={()=>setCategoryModal(true)}>Categories</button>}
     {admin&&<button type="button" className="primary" onClick={()=>setEditing({id:crypto.randomUUID(),name:'',category:state.categories[0]||'',price:0,available:true,image:5})}><Plus size={18}/>Add product</button>}
    </div>
   </div>
   <p className="menu-hint">Search in the top bar · Toggle Available / Sold out · Edit opens product details</p>
   <div className="menu-filters" role="toolbar" aria-label="Menu filters">
    {(['all','available','sold-out'] as const).map(value=><button type="button" key={value} aria-pressed={availability===value} className={availability===value?'active':''} onClick={()=>setAvailability(value)}>{value==='all'?'All':value==='available'?'Available':'Sold out'} {menuCounts[value]}</button>)}
    <button type="button" className={menuSort==='name'?'active':''} onClick={()=>setMenuSort(menuSort==='name'?'menu':'name')}>A–Z</button>
    <button type="button" className={menuSort==='price-low'||menuSort==='price-high'?'active':''} onClick={()=>setMenuSort(menuSort==='price-low'?'price-high':menuSort==='price-high'?'menu':'price-low')}>{menuSort==='price-high'?'Price ↓':'Price ↑'}</button>
   </div>
   <div className="categories management-categories" aria-label="Product categories">{['All',...state.categories].map(c=><button type="button" key={c} aria-pressed={category===c} className={category===c?'selected':''} onClick={()=>setCategory(c)}>{c}</button>)}</div>
  </div>
  <div className="panel table-wrap management-table"><table><thead><tr><th scope="col">Product</th><th scope="col">Category</th><th scope="col" className="management-price">Price</th><th scope="col">Stock</th><th scope="col">Edit</th></tr></thead><tbody>{managedItems.map(i=><tr key={i.id} className={i.available?'':'product-sold-out'}><td><b>{i.name}</b>{!!i.options?.length&&<small className="product-options-label">{i.options.length} choice {i.options.length===1?'group':'groups'}</small>}</td><td>{i.category}</td><td className="management-price"><strong>{money(i.price)}</strong></td><td><button type="button" className={`availability-toggle ${i.available?'is-available':'is-sold-out'}`} role="switch" aria-checked={i.available} aria-label={`Available for billing: ${i.name}`} disabled={!admin||availabilityBusy!==null} onClick={()=>void toggleAvailability(i)}><span className="availability-switch" aria-hidden="true"/>{availabilityBusy===i.id?'…':i.available?'Available':'Sold out'}</button></td><td><button type="button" disabled={!admin} onClick={()=>setEditing(i)}>Edit</button></td></tr>)}</tbody></table>{!managedItems.length&&<div className="empty"><Search/><h3>No products match</h3><p>Clear search or pick All categories.</p><button type="button" onClick={()=>{setSearch('');setCategory('All');setAvailability('all');setMenuSort('menu');}}>Clear filters</button></div>}</div>
 </section>:
 page==='Orders'?<OrderHistory orders={state.orders} jobs={state.jobs} admin={admin} query={historySearch} setQuery={setHistorySearch} view={order=>setPreview({order,kind:'counter'})} cancel={order=>openReason({title:`Cancel ${formatBillNumber(order.reference)}`,hint:'Cancelling excludes this bill from paid sales totals and logs your reason in the audit trail.',action:async reason=>{await unwrap(api.cancel(order.id,reason));}})} amend={order=>setAmending(order)}/>:
 page==='Sales Reports'?(admin?<SalesReports orders={state.orders}/>:<div className="empty"><ShieldCheck/><h2>Admin access required</h2><p>Switch to an administrator to view sensitive reports.</p></div>):
 page==='Expenses'?(admin?<Expenses orders={state.orders} expenses={state.expenses} settings={state.settings} onPrinted={detail=>setToast(detail)} onSave={async expense=>{const updating=(state.expenses||[]).some(row=>row.id===expense.id);await unwrap(api.saveExpense(expense));setState(current=>current?{...current,expenses:[expense,...(current.expenses||[]).filter(row=>row.id!==expense.id)]}:current);setToast(updating?'Expense updated':'Expense saved');}} onDelete={async id=>{await unwrap(api.deleteExpense(id));setState(current=>current?{...current,expenses:(current.expenses||[]).filter(row=>row.id!==id)}:current);setToast('Expense removed');}}/>:<div className="empty"><ShieldCheck/><h2>Admin access required</h2><p>Only an administrator can enter expenses and view monthly net.</p></div>):
 <section className="settings-page">
  <div className="settings-hero"><h1>Settings</h1><p>Shop · printer · backup · staff · audit</p></div>
  {admin?<>
   <SettingsForm settings={state.settings} cloud={cloudWeb} desktopStatus={state.desktopStatus} onSave={async s=>{await unwrap(api.saveSettings(s));await refresh();}} printers={()=>unwrap(api.printers())} test={kind=>unwrap(api.testPrinter(kind))}/>
   <div className="settings-extra">
    <section className="settings-card">
     <h2>Backup</h2>
     <p className="settings-note">{api.mode==='browser'?'Open the desktop POS to export or restore.':'SQLite backup for this machine.'}</p>
     <div className="settings-extra-actions">
      <button type="button" disabled={api.mode==='browser'} onClick={()=>void act(async()=>{await unwrap(api.backup());},'Backup exported')}>Export</button>
      <button type="button" disabled={api.mode==='browser'} onClick={()=>openReason({title:'Restore a database backup',hint:'Restoring replaces the live database and signs out all users. A safety backup is created first.',action:async()=>{await unwrap(api.restore());setSession(null);setState(null);},skipRefresh:true})}>Restore</button>
     </div>
    </section>
    <CloudSyncCard api={api} cloud={cloudWeb} desktopStatus={state.desktopStatus} unwrap={unwrap} act={act}/>
    <AppUpdateCard api={api} unwrap={unwrap} act={act}/>
    <StaffAccountsCard api={api} session={session} unwrap={unwrap} act={act}/>
    <AuditLogCard audit={state.audit||[]}/>
   </div>
  </>:<div className="empty"><ShieldCheck/><h2>Admin access required</h2><p>Settings are restricted to administrators.</p></div>}
 </section>}
 <footer className="workspace-footer"><span>Made for a busy kitchen. Built for a better day.</span><span>● Ready for offline billing</span></footer></main>
 {toast&&<div className="toast" role="status"><Check size={18}/>{toast}</div>}
 {choosing&&<ChoicePicker item={choosing} close={()=>setChoosing(null)} confirm={choices=>{add(choosing,choices);setChoosing(null);}}/>}
 {splitOpen&&<Modal title="Split payment" close={()=>setSplitOpen(false)}><SplitPaymentModal totalPaise={total.total} initialSplits={splitPayments.length>=2?splitPayments:undefined} initialCashTendered={splitCashTendered} close={()=>setSplitOpen(false)} apply={(payments,cashTendered)=>{setSplitPayments(payments);setSplitCashTendered(cashTendered);setPayment('Split');setSplitOpen(false);changed();}}/></Modal>}
 {inspecting&&<ComboDetailsModal item={inspecting} close={()=>setInspecting(null)} add={()=>{const target=inspecting;setInspecting(null);add(target);}}/>}
 {editing&&<ProductEditor key={editing.id} item={editing} categories={state.categories} existing={state.items.some(i=>i.id===editing.id)} canDelete={admin&&!!api.deleteItem} close={()=>setEditing(null)} save={async item=>{await unwrap(api.saveItem(item));await refresh();setEditing(null);setToast('Product saved');}} remove={async id=>{await unwrap(api.deleteItem!(id));await refresh();setEditing(null);setToast('Product deleted');}}/>}
 {categoryModal&&<CategoryModal categories={state.categories} canDelete={admin&&!!api.deleteCategory} close={()=>setCategoryModal(false)} save={async(name,previous)=>{await unwrap(api.saveCategory(name,previous));setCategoryModal(false);await refresh();setToast('Category saved');}} remove={async name=>{await unwrap(api.deleteCategory!(name));setCategoryModal(false);await refresh();setToast('Category removed');}}/>}
 {reason&&<Modal title={reason.title} close={()=>{setReason(null);setReasonError('');}}>{reason.hint&&<p className="muted">{reason.hint}</p>}<form noValidate onSubmit={e=>{e.preventDefault();const val=reasonText.trim();if(!val){setReasonError('Enter a reason before confirming.');return;}void act(async()=>{await reason.action(val);setReason(null);setReasonText('');setReasonError('');},'Saved',reason.skipRefresh);}}><label>Reason / operator confirmation<textarea name="reason" required maxLength={300} value={reasonText} onChange={e=>{setReasonText(e.target.value);if(reasonError)setReasonError('');}}/></label>{reasonError&&<p className="error" role="alert">{reasonError}</p>}<button className="primary" disabled={!reasonText.trim()}>Confirm action</button></form></Modal>}
 {amending&&<Modal title={`Edit bill · ${formatBillNumber(amending.reference)}`} close={()=>setAmending(null)}><AmendOrderModal order={state.orders.find(o=>o.id===amending.id)||amending} items={state.items} close={()=>setAmending(null)} save={async input=>{const order=await unwrap(api.amendOrder(input));setState(current=>current?{...current,orders:current.orders.map(row=>row.id===order.id?order:row)}:current);setAmending(null);setPreview({order,kind:'counter',copy:true});setToast('Bill corrected. Printing updated copies.');void refresh();}}/></Modal>}
 {preview&&<Modal wide className="print-preview-dialog" title={`${formatBillNumber(preview.order.reference)} · Saved order`} close={()=>setPreview(null)}><PrintPreview order={state.orders.find(o=>o.id===preview.order.id)||preview.order} jobs={state.jobs} kind={preview.kind} copy={preview.copy} admin={admin} cloud={cloudWeb} select={(kind,copy)=>setPreview({...preview,kind,copy})} print={async id=>{if(id.startsWith('pending-')){await refresh();return;}await unwrap(api.print(id));await refresh();setToast('Print job updated');}} review={job=>openReason({title:'Review & reprint',hint:'For print copies, check the physical printer first. A reprint prints another copy of the same bill.',action:async reason=>{await unwrap(api.print(job.id,reason));}})}/></Modal>}
 </div>;
}

const BillingProductGrid=memo(function BillingProductGrid({items,onAdd,onInspect}:{items:Item[];onAdd:(item:Item)=>void;onInspect:(item:Item)=>void}){
 return <div className="product-grid billing-products">{items.map(item=><div className="menu-product-card" key={item.id}><button className={`product menu-product${item.available?'':' is-sold-out'}`} onClick={()=>onAdd(item)} disabled={!item.available} aria-disabled={!item.available} aria-label={item.available?`${item.options?.length?'Choose':'Add'} ${item.name}, ${money(item.price)}`:`${item.name} sold out, ${money(item.price)}`}><div className="menu-product-top"><FoodThumb item={item} iconSize={22}/><span className="menu-product-category">{item.available?item.category:'Sold out'}</span></div><div className="product-info"><h3>{item.name}</h3>{item.description&&<p className="product-description">{item.description}</p>}<div className="product-bottom"><strong>{money(item.price)}</strong><span className="add">{item.available?<><Plus size={15}/>{item.options?.length?'Choose':'Add'}</>:<>Sold out</>}</span></div></div></button>{item.description?.trim()&&<button type="button" className="menu-product-info-btn" title={item.description} aria-label={`View items in ${item.name}`} onClick={()=>onInspect(item)}><Info size={15}/></button>}</div>)}</div>;
});

function PageTitle({title,subtitle,action}:{title:string;subtitle:string;action?:ReactNode}){return <div className="page-title"><div><h1>{title}</h1><p className="muted">{subtitle}</p></div><div className="row-actions">{action}</div></div>;}
function Modal({title,close,children,wide=false,className=''}:{title:string;close:()=>void;children:ReactNode;wide?:boolean;className?:string}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{ref.current?.showModal();},[]);return <dialog ref={ref} className={`${wide?'wide ':''}${className}`} onCancel={close} onClick={e=>{if(e.target===e.currentTarget)close();}}><div className="modal-heading"><h2>{title}</h2><button aria-label="Close dialog" onClick={close}><X size={20}/></button></div>{children}</dialog>;}
function productPhotoUrl(photo:string){
 if(photo.startsWith('data:'))return photo;
 if(photo.startsWith('product-photos/')){
  if(typeof location!=='undefined'&&/^https?:/.test(location.protocol))return `/${photo}`;
  return `http://127.0.0.1:17373/${photo}`;
 }
 return photo;
}
function FoodThumb({item,iconSize=22,className=''}:{item:Pick<Item,'image'|'photo'>;iconSize?:number;className?:string}){
 const [broken,setBroken]=useState(false);
 if(item.photo&&!broken)return <span className={`food-photo custom-food-photo ${className}`} aria-hidden="true"><img src={productPhotoUrl(item.photo)} alt="" loading="lazy" decoding="async" onError={()=>setBroken(true)}/></span>;
 return <span className={`food-photo client-food-${item.image} ${className}`} aria-hidden="true">{item.image===5&&<UtensilsCrossed size={iconSize}/>}</span>;
}
async function readProductPhoto(file:File){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Use a JPG, PNG or WebP image.');
 if(file.size>2_500_000)throw Error('Image must be under 2.5 MB.');
 const bitmap=await createImageBitmap(file);
 try{
  const maxEdge=200,scale=Math.min(1,maxEdge/Math.max(bitmap.width,bitmap.height));
  const width=Math.max(1,Math.round(bitmap.width*scale)),height=Math.max(1,Math.round(bitmap.height*scale));
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Could not prepare image.');
  ctx.drawImage(bitmap,0,0,width,height);
  let quality=0.7,data=canvas.toDataURL('image/jpeg',quality);
  while(data.length>180000&&quality>0.35){quality-=0.1;data=canvas.toDataURL('image/jpeg',quality);}
  if(data.length>180000)throw Error('Image is still too large after compression. Choose a simpler photo.');
  return data;
 }finally{bitmap.close();}
}

function ChoicePicker({item,close,confirm}:{item:Item;close:()=>void;confirm:(choices:Record<string,string>)=>void}){
 const [choices,setChoices]=useState<Record<string,string>>(()=>Object.fromEntries((item.options||[]).map(o=>[o.name,''])));
 const ready=(item.options||[]).every(o=>!!choices[o.name]);
 return <Modal title={item.name} close={close}><p className="muted">{item.description}</p><div className="choice-picker">{(item.options||[]).map(o=><label key={o.name}>{o.name}<ResponsiveSelect required value={choices[o.name]||''} placeholder="Select an option" aria-label={o.name} options={o.values.map(v=>({value:v,label:v}))} onChange={value=>setChoices(current=>({...current,[o.name]:value}))}/></label>)}</div><button className="primary" disabled={!ready} onClick={()=>confirm(choices)}>Add to order · {money(item.price)}</button></Modal>;
}
function ComboDetailsModal({item,close,add}:{item:Item;close:()=>void;add:()=>void}){
 const parts=(item.description||'').split(/\s*\+\s*/).map(p=>p.trim()).filter(Boolean);
 return <Modal title={item.name} close={close}>
  <div className="combo-details">
   <div className="combo-details-meta">
    <span className="combo-details-badge">{item.category}</span>
    <strong>{money(item.price)}</strong>
    {!item.available&&<span className="combo-details-soldout">Sold out</span>}
   </div>
   {parts.length>0&&<div className="combo-details-section">
    <small>Included items</small>
    <ul className="combo-items-list">{parts.map((part,index)=><li key={index}>{part}</li>)}</ul>
   </div>}
   {!!item.options?.length&&<div className="combo-details-section">
    <small>Customer choices</small>
    <ul className="combo-options-list">{item.options.map(o=><li key={o.name}><b>{o.name}:</b> {o.values.join(' / ')}</li>)}</ul>
   </div>}
   <div className="combo-details-actions">
    <button type="button" onClick={close}>Close</button>
    {item.available&&<button type="button" className="primary" onClick={add}>{item.options?.length?'Choose & add':'Add to bill'} · {money(item.price)}</button>}
   </div>
  </div>
 </Modal>;
}
function CategoryModal({categories,canDelete,close,save,remove}:{categories:string[];canDelete:boolean;close:()=>void;save:(name:string,previous?:string)=>Promise<void>;remove:(name:string)=>Promise<void>}){
 const [previous,setPrevious]=useState('');
 const [name,setName]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 return <Modal title="Manage categories" close={close}><p className="muted">Create, rename, or remove an empty category.</p><form onSubmit={e=>{e.preventDefault();if(busy||!name.trim())return;setBusy(true);setError('');void save(name.trim(),previous||undefined).catch(err=>setError(err instanceof Error?err.message:String(err))).finally(()=>setBusy(false));}}><label>Category to rename or delete<ResponsiveSelect value={previous} placeholder="Create new category" onChange={setPrevious} options={[{value:'',label:'Create new category'},...categories.map(c=>({value:c,label:c}))]}/></label><label>Name<input value={name} maxLength={40} required onChange={e=>setName(e.target.value)}/></label>{error&&<p className="error" role="alert">{error}</p>}<div className="editor-actions">{canDelete&&previous&&<button type="button" className="danger" disabled={busy} onClick={()=>{if(busy)return;setBusy(true);setError('');void remove(previous).catch(err=>setError(err instanceof Error?err.message:String(err))).finally(()=>setBusy(false));}}>Delete empty</button>}<button className="primary" disabled={busy}>{busy?'Saving…':'Save category'}</button></div></form></Modal>;
}
function ProductEditor({item,categories,existing,canDelete,close,save,remove}:{item:Item;categories:string[];existing:boolean;canDelete:boolean;close:()=>void;save:(item:Item)=>Promise<void>;remove:(id:string)=>Promise<void>}){
 const [imageChoice,setImageChoice]=useState(item.image);
 const [category,setCategory]=useState(item.category);
 const [customPhoto,setCustomPhoto]=useState(item.photo||'');
 const [options,setOptions]=useState((item.options||[]).map(o=>({name:o.name,values:o.values.join('\n')})));
 const [choicesOpen,setChoicesOpen]=useState(!!(item.options||[]).length);
 const [confirmDelete,setConfirmDelete]=useState(false);
 const [saving,setSaving]=useState(false),[error,setError]=useState('');const savingLock=useRef(false);
 const previewItem={image:imageChoice,photo:customPhoto||undefined};
 return <Modal title={existing?'Edit product':'Add product'} close={()=>{if(!saving)close();}} className="product-editor-dialog">
  <form className="product-editor" onSubmit={async e=>{e.preventDefault();if(savingLock.current)return;const f=new FormData(e.currentTarget);savingLock.current=true;setSaving(true);setError('');try{const choices=options.map(o=>({name:o.name.trim(),values:o.values.split('\n').map(v=>v.trim()).filter(Boolean)}));if(new Set(choices.map(o=>o.name.toLowerCase())).size!==choices.length)throw Error('Choice group names must be unique.');if(choices.some(o=>!o.name||o.values.length<1||o.values.length>10||o.values.some(v=>v.length>60)||new Set(o.values.map(v=>v.toLowerCase())).size!==o.values.length))throw Error('Each choice group needs 1–10 unique options, up to 60 characters each.');if(!category)throw Error('Select a category');const next:Item={...item,name:String(f.get('name')).trim(),category,price:Math.round(Number(f.get('price'))*100),image:imageChoice,description:String(f.get('description')||'').trim(),available:f.get('available')==='on',options:choices};if(customPhoto)next.photo=customPhoto;else delete next.photo;await save(next);}catch(e){setError(e instanceof Error?e.message:'Could not save product');}finally{savingLock.current=false;setSaving(false);}}}>
   <fieldset disabled={saving} className="product-editor-fields">
    <div className="editor-main">
     <label>Name<input name="name" defaultValue={item.name} required maxLength={100}/></label>
     <label>Category<ResponsiveSelect required value={category} placeholder="Select category" onChange={setCategory} options={categories.map(c=>({value:c,label:c}))}/></label>
     <label>Price ₹<input name="price" type="number" min="0" max="100000" step="0.01" defaultValue={item.price/100} required/></label>
     <label className="editor-span">Details<textarea name="description" defaultValue={item.description||''} maxLength={800} rows={3} placeholder="Optional portion / combo note"/></label>
    </div>
    {!categories.length&&<p className="error" role="alert">Create a category first.</p>}
    <div className="editor-photo">
     <FoodThumb item={previewItem} iconSize={28} className="editor-image-preview"/>
     <div className="editor-photo-actions">
      <label className="editor-upload-label">Photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;void readProductPhoto(file).then(data=>{setCustomPhoto(data);setError('');}).catch(err=>setError(err instanceof Error?err.message:'Could not read image'));}}/></label>
      {customPhoto?<button type="button" onClick={()=>setCustomPhoto('')}>Remove photo</button>:<button type="button" onClick={()=>{setCustomPhoto('');setImageChoice(5);}}>Use icon</button>}
     </div>
    </div>
    <div className="editor-choices">
     <button type="button" className="editor-choices-toggle" aria-expanded={choicesOpen} onClick={()=>setChoicesOpen(open=>!open)}>
      {choicesOpen?'Hide':'Show'} billing choices {options.length?`(${options.length})`:''}
     </button>
     {choicesOpen&&<>
      <p className="editor-note">Customer picks one option per group at billing. Same product price.</p>
      {options.map((o,index)=><div className="editor-option" key={index}>
       <label>Group name<input value={o.name} required maxLength={60} placeholder="e.g. Drink" onChange={e=>setOptions(rows=>rows.map((row,i)=>i===index?{...row,name:e.target.value}:row))}/></label>
       <label>Options — one per line<textarea value={o.values} required rows={3} placeholder={'Cola\nLemon soda'} onChange={e=>setOptions(rows=>rows.map((row,i)=>i===index?{...row,values:e.target.value}:row))}/></label>
       <button type="button" onClick={()=>setOptions(rows=>rows.filter((_,i)=>i!==index))}>Remove</button>
      </div>)}
      <button type="button" disabled={options.length>=8} onClick={()=>setOptions(rows=>[...rows,{name:'',values:''}])}><Plus size={16}/>Add choice group</button>
     </>}
    </div>
    <label className="checkbox"><input name="available" type="checkbox" defaultChecked={item.available}/>Available for billing</label>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="editor-actions">
     {existing&&canDelete&&(confirmDelete
      ?<button type="button" className="danger" disabled={saving} onClick={()=>{if(savingLock.current)return;savingLock.current=true;setSaving(true);setError('');void remove(item.id).catch(e=>setError(e instanceof Error?e.message:'Could not delete product')).finally(()=>{savingLock.current=false;setSaving(false);});}}>Confirm delete</button>
      :<button type="button" className="danger" disabled={saving} onClick={()=>setConfirmDelete(true)}>Delete</button>)}
     <button type="button" disabled={saving} onClick={()=>{if(!saving)close();}}>Cancel</button>
     <button type="submit" className="primary" disabled={!categories.length||saving}>{saving?'Saving…':'Save product'}</button>
    </div>
   </fieldset>
  </form>
 </Modal>;
}
