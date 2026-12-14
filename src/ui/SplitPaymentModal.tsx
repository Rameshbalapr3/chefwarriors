import {useState} from 'react';
import {Plus,Trash2} from 'lucide-react';
import {PAYMENT_METHODS,money,type PaymentMethod,type PaymentSplit} from '../domain/model';
import {ResponsiveSelect} from './ResponsiveSelect';

type DraftSplit={method:PaymentMethod;amount:string};

type Props={
 totalPaise:number;
 initialSplits?:PaymentSplit[];
 initialCashTendered?:number;
 close:()=>void;
 apply:(payments:PaymentSplit[],cashTendered?:number)=>void;
};

const formatRupees=(paise:number)=>paise%100===0?String(paise/100):(paise/100).toFixed(2);
const toPaise=(value:string)=>{
 if(!value.trim())return 0;
 const n=Number(value);
 return Number.isFinite(n)&&n>0?Math.round(n*100):NaN;
};

export function SplitPaymentModal({totalPaise,initialSplits,initialCashTendered,close,apply}:Props){
 const [rows,setRows]=useState<DraftSplit[]>(()=>{
  if(initialSplits&&initialSplits.length>=2){
   return initialSplits.map(p=>({method:p.method,amount:formatRupees(p.amount)}));
  }
  return [{method:'Cash',amount:''},{method:'UPI',amount:''}];
 });
 const [cashInput,setCashInput]=useState(()=>{
  const cashRow=initialSplits?.find(p=>p.method==='Cash');
  if(cashRow&&initialCashTendered&&initialCashTendered>cashRow.amount)return formatRupees(initialCashTendered);
  return '';
 });

 const parsed=rows.map(r=>({method:r.method,paise:toPaise(r.amount)}));
 const invalidAmount=parsed.some(p=>!Number.isFinite(p.paise)||p.paise<=0);
 const duplicateMethod=new Set(rows.map(r=>r.method)).size!==rows.length;
 const splitSum=parsed.reduce((sum,p)=>sum+(Number.isFinite(p.paise)?p.paise:0),0);
 const remaining=totalPaise-splitSum;
 const cashPart=parsed.find(p=>p.method==='Cash');
 const cashPaise=cashPart&&Number.isFinite(cashPart.paise)?cashPart.paise:0;
 const tenderedPaise=cashPart?(cashInput.trim()?Math.round(Number(cashInput)*100):cashPaise):totalPaise;
 const cashError=cashPart&&cashInput.trim()!==''&&(!Number.isFinite(tenderedPaise)||tenderedPaise<cashPaise)?`Cash received must cover ${money(cashPaise)}`:'';
 const changeDue=cashPart&&!cashError&&tenderedPaise>cashPaise?tenderedPaise-cashPaise:0;
 const ready=!invalidAmount&&!duplicateMethod&&remaining===0&&!cashError;

 function updateAmount(index:number,value:string){
  setRows(current=>{
   const next=current.map((r,i)=>i===index?{...r,amount:value}:r);
   if(next.length===2){
    const other=index===0?1:0;
    const p=toPaise(value);
    if(Number.isFinite(p)&&p>0&&p<totalPaise){
     next[other]={...next[other],amount:formatRupees(totalPaise-p)};
    }
   }
   return next;
  });
 }

 function updateMethod(index:number,method:PaymentMethod){
  setRows(current=>current.map((r,i)=>i===index?{...r,method}:r));
 }

 function splitHalf(){
  const first=Math.floor(totalPaise/2);
  const second=totalPaise-first;
  setRows(current=>{
   const m0=current[0]?.method||'Cash';
   const m1=current[1]?.method||(m0==='UPI'?'Card':'UPI');
   return [{method:m0,amount:formatRupees(first)},{method:m1,amount:formatRupees(second)}];
  });
 }

 function addMethod(){
  if(rows.length>=4)return;
  const used=new Set(rows.map(r=>r.method));
  const nextMethod=PAYMENT_METHODS.find(m=>!used.has(m))||PAYMENT_METHODS[0];
  const fill=remaining>0?formatRupees(remaining):'';
  setRows(current=>[...current,{method:nextMethod,amount:fill}]);
 }

 function removeRow(index:number){
  if(rows.length<=2)return;
  setRows(current=>current.filter((_,i)=>i!==index));
 }

 function submit(){
  if(!ready)return;
  const payments:PaymentSplit[]=parsed.map(p=>({method:p.method,amount:p.paise}));
  apply(payments,cashPart?tenderedPaise:totalPaise);
 }

 return <div className="split-payment">
  <div className="split-payment-head">
   <div><small>Bill total</small><strong>{money(totalPaise)}</strong></div>
   <button type="button" className="split-half-btn" onClick={splitHalf}>50 / 50</button>
  </div>

  <div className="split-rows">
   {rows.map((row,index)=><div className="split-row" key={index}>
    <ResponsiveSelect aria-label={`Payment method ${index+1}`} value={row.method} options={PAYMENT_METHODS.map(m=>({value:m,label:m==='UPI'?'UPI / GPay':m}))} onChange={v=>updateMethod(index,v as PaymentMethod)}/>
    <label className="split-amount-label">
     <span>Amount ₹</span>
     <input type="number" min="0.01" max="1000000" step="0.01" inputMode="decimal" placeholder="0" aria-label={`Amount ${index+1}`} value={row.amount} onChange={e=>updateAmount(index,e.target.value)}/>
    </label>
    {rows.length>2&&<button type="button" className="danger split-remove-btn" aria-label={`Remove method ${index+1}`} onClick={()=>removeRow(index)}><Trash2 size={16}/></button>}
   </div>)}
  </div>

  {rows.length<4&&<button type="button" className="split-add-btn" onClick={addMethod}><Plus size={16}/>Add payment method</button>}

  {cashPart&&<div className="split-cash-box">
   <label>Cash received ₹ (optional)<input type="number" min="0" step="0.01" inputMode="decimal" placeholder={formatRupees(cashPaise)} value={cashInput} onChange={e=>setCashInput(e.target.value)}/></label>
   {changeDue>0&&<p className="split-change">Change to return: <strong className="accent">{money(changeDue)}</strong></p>}
  </div>}

  <div className={`split-status${ready?' is-ready':''}`}>
   <span>Entered: <b>{money(splitSum)}</b></span>
   <span>{remaining===0?'Matched ✓':remaining>0?`Remaining: ${money(remaining)}`:`Over by: ${money(-remaining)}`}</span>
  </div>

  {(duplicateMethod||cashError)&&<p className="error" role="alert">{duplicateMethod?'Choose each payment method only once.':cashError}</p>}

  <div className="split-actions">
   <button type="button" onClick={close}>Cancel</button>
   <button type="button" className="primary" disabled={!ready} onClick={submit}>Apply split</button>
  </div>
 </div>;
}
