import {useEffect,useMemo,useRef,useState} from 'react';
import {ChevronDown,HandCoins,Pencil,Printer,Trash2,X} from 'lucide-react';
import {dailyPnL,localDate,localMonth,money,monthlyPnL,normalizeExpenses,type Expense,type Order,type Settings} from '../domain/model';
import {expenseBillHtml} from '../domain/receipt';
import {ResponsiveSelect} from './ResponsiveSelect';
import {browserServices} from '../adapters/browser/services';
import type {Result} from '../contracts/services';

const api=window.pos||browserServices();
async function unwrap<T>(result:Promise<Result<T>>){const value=await result;if(!value.ok)throw Error(value.error);return value.data;}

const dayLabel=(value:string)=>new Date(`${value}T12:00:00`).toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'});
const monthLabel=(value:string)=>new Date(`${value}-01T12:00:00`).toLocaleDateString('en-IN',{month:'long',year:'numeric'});
const today=()=>localDate(new Date().toISOString());
const thisMonth=()=>localMonth(new Date().toISOString());
const shiftDay=(value:string,delta:number)=>{const d=new Date(`${value}T12:00:00`);d.setDate(d.getDate()+delta);return localDate(d.toISOString());};
const yesterday=()=>shiftDay(today(),-1);
const EXPENSE_WHAT_FOR=['Chicken','Grocery','Vegetable','Sunflower Oil','Palm Oil','Coopus Bread','Burger Bread','Others'] as const;
const OTHER_WHAT_FOR='Others';
const isPreset=(value:string)=>(EXPENSE_WHAT_FOR as readonly string[]).includes(value);

type Props={
 orders:Order[];
 expenses:Expense[]|undefined;
 settings:Settings;
 onSave:(expense:Expense)=>Promise<void>;
 onDelete:(id:string)=>Promise<void>;
 onPrinted?:(detail:string)=>void;
};

export function Expenses({orders,expenses,settings,onSave,onDelete,onPrinted}:Props){
 const [period,setPeriod]=useState<'day'|'month'>('day');
 const [day,setDay]=useState(today);
 const [month,setMonth]=useState(thisMonth);
 const [whatFor,setWhatFor]=useState('');
 const [whatOpen,setWhatOpen]=useState(false);
 const [editing,setEditing]=useState<Expense|null>(null);
 const [expenseDate,setExpenseDate]=useState(today);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const whatRef=useRef<HTMLDivElement>(null);
 const all=normalizeExpenses(expenses);
 const showOther=whatFor===OTHER_WHAT_FOR;
 const editingOther=editing?(!isPreset(editing.category)||editing.category===OTHER_WHAT_FOR):false;
 useEffect(()=>{
  if(!whatOpen)return;
  const onPointer=(event:PointerEvent)=>{if(whatRef.current&&!whatRef.current.contains(event.target as Node))setWhatOpen(false);};
  const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')setWhatOpen(false);};
  document.addEventListener('pointerdown',onPointer);
  document.addEventListener('keydown',onKey);
  return ()=>{document.removeEventListener('pointerdown',onPointer);document.removeEventListener('keydown',onKey);};
 },[whatOpen]);
 const listed=useMemo(()=>{
  const rows=period==='day'?all.filter(e=>e.date===day):all.filter(e=>e.date.slice(0,7)===month);
  return rows.sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
 },[all,period,day,month]);
 const pnl=period==='day'?dailyPnL(orders,all,day):monthlyPnL(orders,all,month);
 const isToday=day===today();
 const isYesterday=day===yesterday();
 const isThisMonth=month===thisMonth();
 const monthOptions=useMemo(()=>{
  const set=new Set<string>([thisMonth(),...all.map(e=>e.date.slice(0,7)),...orders.map(o=>localMonth(o.created))]);
  return [...set].sort((a,b)=>b.localeCompare(a));
 },[all,orders]);
 const otherDayCount=useMemo(()=>{
  if(period!=='day')return 0;
  return all.filter(e=>e.date!==day).length;
 },[all,period,day]);
 const yesterdayCount=useMemo(()=>all.filter(e=>e.date===yesterday()).length,[all]);
 const rangeLabel=period==='day'?(isToday?'Today':isYesterday?'Yesterday':dayLabel(day)):(isThisMonth?'This month':monthLabel(month));
 const expenseHint=listed.length?`${listed.length} entr${listed.length===1?'y':'ies'}`:(period==='day'?'None yet':'No entries');

 function clearForm(form?:HTMLFormElement){
  setEditing(null);
  setWhatFor('');
  setWhatOpen(false);
  setExpenseDate(today());
  setError('');
  if(form)form.reset();
 }

 function startEdit(row:Expense){
  setEditing(row);
  setWhatFor(isPreset(row.category)?row.category:OTHER_WHAT_FOR);
  setWhatOpen(false);
  setExpenseDate(row.date);
  setError('');
  setDay(row.date);
  setMonth(row.date.slice(0,7));
  setPeriod('day');
 }

 async function submit(form:HTMLFormElement){
  if(busy)return;
  const data=new FormData(form);
  const amountRupees=Number(data.get('amount'));
  const picked=String(data.get('whatFor')||'').trim();
  const other=String(data.get('otherCategory')||'').trim();
  const category=picked===OTHER_WHAT_FOR?other:picked;
  if(!picked){setError('Choose what this expense is for.');return;}
  if(picked===OTHER_WHAT_FOR&&!other){setError('Type the other expense name.');return;}
  if(!Number.isFinite(amountRupees)||amountRupees<=0){setError('Enter an amount greater than zero.');return;}
  const expense:Expense={
   id:editing?.id||crypto.randomUUID(),
   date:String(data.get('date')||today()),
   amount:Math.round(amountRupees*100),
   category,
   note:String(data.get('note')||'').trim()||undefined
  };
  setBusy(true);setError('');
  try{
   await onSave(expense);
   clearForm(form);
   setDay(expense.date);
   setMonth(expense.date.slice(0,7));
   setPeriod('day');
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }

 async function remove(id:string){
  if(busy)return;
  setBusy(true);setError('');
  try{
   await onDelete(id);
   if(editing?.id===id)clearForm();
  }
  catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }

 function browserBillFallback(html:string){
  const frame=document.createElement('iframe');
  frame.setAttribute('aria-hidden','true');
  frame.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  const doc=frame.contentDocument;
  if(!doc){frame.remove();setError('Could not open print preview.');return;}
  doc.open();doc.write(html);doc.close();
  let cleaned=false;
  const cleanup=()=>{if(cleaned)return;cleaned=true;frame.remove();};
  const run=()=>{
   try{
    frame.contentWindow?.addEventListener('afterprint',cleanup,{once:true});
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
   }catch{setError('Print dialog could not open.');cleanup();}
   finally{setTimeout(cleanup,60000);}
  };
  if(frame.contentDocument?.readyState==='complete')setTimeout(run,50);
  else frame.onload=run;
 }

 async function printBill(){
  if(busy)return;
  setError('');
  const payload={
   periodLabel:period==='day'?`Day · ${rangeLabel}`:`Month · ${rangeLabel}`,
   expenses:listed,
   sales:pnl.sales,
   expenseTotal:pnl.expenses,
   net:pnl.net
  };
  const html=expenseBillHtml({settings,...payload});
  /* Desktop/local POS or Cloud Web with online Shop PC: silent thermal print. Offline browser: dialog fallback. */
  setBusy(true);
  try{
   const detail=await unwrap(api.printExpenseBill(payload));
   onPrinted?.(detail||'Expense bill sent to printer.');
  }catch(e){
   const message=e instanceof Error?e.message:'Expense bill could not print.';
   /* Offline / no desktop printer service: browser dialog with thermal CSS. Keep real printer errors visible. */
   if(/Shop desktop POS is offline|Printers are available only on the desktop|Use the shop desktop POS|Unknown POS action|Cannot reach the cloud|Cannot reach the local POS/i.test(message))browserBillFallback(html);
   else setError(message);
  }finally{setBusy(false);}
 }

 return <section className="expenses-pos">
  <header className="expense-hero">
   <div className="expense-hero-top">
    <h1>Expenses</h1>
    <div className="expense-segment" role="group" aria-label="View">
     <button type="button" className={period==='day'?'selected':''} aria-pressed={period==='day'} onClick={()=>setPeriod('day')}>Day</button>
     <button type="button" className={period==='month'?'selected':''} aria-pressed={period==='month'} onClick={()=>setPeriod('month')}>Month</button>
    </div>
    <button type="button" className="expense-print" disabled={busy} onClick={printBill}><Printer size={20}/>Print</button>
   </div>
   <div className="expense-controls">
    {period==='day'
     ?<>
      <label className="expense-control">Date<input type="date" value={day} max={today()} onChange={e=>setDay(e.target.value||today())}/></label>
      {!isToday&&<button type="button" className="expense-jump" onClick={()=>setDay(today())}>Today</button>}
      {!isYesterday&&<button type="button" className="expense-jump" onClick={()=>setDay(yesterday())}>Yesterday{yesterdayCount?` · ${yesterdayCount}`:''}</button>}
     </>
     :<>
      <label className="expense-control">Month<ResponsiveSelect value={month} onChange={setMonth} options={monthOptions.map(value=>({value,label:monthLabel(value)}))}/></label>
      {!isThisMonth&&<button type="button" className="expense-jump" onClick={()=>setMonth(thisMonth())}>This month</button>}
     </>}
    <strong className="expense-showing" aria-live="polite">{rangeLabel}</strong>
   </div>
   {period==='day'&&!listed.length&&otherDayCount>0&&<p className="expense-other-hint" role="status">{otherDayCount} other entr{otherDayCount===1?'y':'ies'} on different days — open Yesterday or pick a date.</p>}
  </header>

  <div className="expense-summary" aria-label="Totals">
   <article>
    <span>Sales</span>
    <strong>{money(pnl.sales)}</strong>
    <small>{rangeLabel}</small>
   </article>
   <article>
    <span>Expenses</span>
    <strong>{money(pnl.expenses)}</strong>
    <small>{expenseHint}</small>
   </article>
   <article className="expense-profit">
    <span>Profit</span>
    <strong className={pnl.net<0?'expense-net-negative':''}>{money(pnl.net)}</strong>
    <small>Sales − expenses</small>
   </article>
  </div>

  <div className="expense-workspace">
   <section className="panel expense-add">
    <div className="expense-form-head">
     <h2>{editing?'Edit expense':'Add expense'}</h2>
     {editing&&<button type="button" className="expense-cancel-edit" onClick={()=>clearForm()}><X size={18}/>Cancel</button>}
    </div>
    <form key={editing?.id||'new-expense'} onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>
     <div className="expense-form-grid">
      <div className="expense-span expense-what" ref={whatRef}>
       <span className="expense-what-label" id="expense-what-label">What for?</span>
       <input type="hidden" name="whatFor" value={whatFor} required/>
       <button type="button" className={`expense-what-trigger${whatOpen?' open':''}`} aria-haspopup="listbox" aria-expanded={whatOpen} aria-labelledby="expense-what-label" onClick={()=>setWhatOpen(open=>!open)}>
        <span>{whatFor||'Select item'}</span>
        <ChevronDown size={20}/>
       </button>
       {whatOpen&&<ul className="expense-what-menu" role="listbox" aria-labelledby="expense-what-label">
        {EXPENSE_WHAT_FOR.map(option=><li key={option}>
         <button type="button" role="option" aria-selected={whatFor===option} className={whatFor===option?'selected':''} onClick={()=>{setWhatFor(option);setWhatOpen(false);setError('');}}>{option}</button>
        </li>)}
       </ul>}
      </div>
      {showOther&&<label className="expense-span">Type other<input name="otherCategory" required maxLength={40} placeholder="Type expense name…" autoComplete="off" autoFocus defaultValue={editingOther?editing?.category:''}/></label>}
      <label>Amount ₹<input name="amount" type="number" min="0.01" max="1000000" step="0.01" required placeholder="0.00" inputMode="decimal" defaultValue={editing?String(editing.amount/100):''}/></label>
      <label>Date<input name="date" type="date" required value={expenseDate} onChange={e=>setExpenseDate(e.target.value||today())} max={today()}/></label>
      <label className="expense-span">Note<input name="note" maxLength={200} placeholder="Optional" defaultValue={editing?.note||''}/></label>
     </div>
     {error&&<p className="error" role="alert">{error}</p>}
     <button className="primary expense-save" disabled={busy} type="submit"><HandCoins size={22}/>{busy?'Saving…':(editing?'Update expense':'Save expense')}</button>
    </form>
   </section>

   <section className="panel expense-list">
    <div className="expense-list-head">
     <h2>List</h2>
     <small>{listed.length?`${listed.length} · ${rangeLabel}`:'Empty'}</small>
    </div>
    {listed.length
     ?<div className="expense-table-wrap">
      <table className="expense-table">
       <thead>
        <tr><th scope="col">Date</th><th scope="col">Item</th><th scope="col" className="expense-col-cost">Cost</th><th scope="col" className="expense-col-action"><span className="sr-only">Actions</span></th></tr>
       </thead>
       <tbody>
        {listed.map(row=><tr key={row.id} className={editing?.id===row.id?'expense-row-editing':''}>
         <td className="expense-card-date">{dayLabel(row.date)}</td>
         <td className="expense-card-item"><b>{row.category}</b>{row.note&&<small>{row.note}</small>}</td>
         <td className="expense-card-cost">{money(row.amount)}</td>
         <td className="expense-col-action">
          <div className="expense-row-actions">
           <button type="button" className="expense-edit" aria-label={`Edit ${row.category}`} disabled={busy} onClick={()=>startEdit(row)}><Pencil size={18}/></button>
           <button type="button" className="expense-delete" aria-label={`Delete ${row.category}`} disabled={busy} onClick={()=>void remove(row.id)}><Trash2 size={18}/></button>
          </div>
         </td>
        </tr>)}
       </tbody>
      </table>
     </div>
     :<div className="expense-empty-state">
      <HandCoins size={32}/>
      <p>No expenses for {rangeLabel.toLowerCase()}.</p>
      <small>Tap Save expense on the left.</small>
     </div>}
   </section>
  </div>
 </section>;
}
