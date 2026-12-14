import {amendOrderSchema,checkoutSchema,expenseSchema,itemSchema,settingsSchema,calculate,dailyTokenTaken,localDate,money,nextBillReference,nextDailyToken,normalizeExpenses,resolveTaxMode,type AmendOrder,type State,type Session,type Checkout,type Order,type Item,type Settings,type Job,type Expense,type PaymentSplit} from '../domain/model';
export function requireAdmin(session:Session):Session{if(session.role!=='admin')throw Error('Administrator permission required');return session;}
export function audit(s:State,actor:Session,action:string,record:string,reason=''){s.audit.push({at:new Date().toISOString(),actor:actor.username,action,record,reason});}
function expensesOf(s:State){s.expenses=normalizeExpenses(s.expenses);return s.expenses;}
function resolveOrderPayment(payment:Checkout['payment'],rawSplits:PaymentSplit[]|undefined,total:number,cashTendered?:number,fallbackCashTendered?:number):{payment:Checkout['payment'];payments?:PaymentSplit[];tendered:number;change:number}{
 if(payment==='Split'){
  if(!rawSplits||rawSplits.length<2)throw Error('Add at least two payment methods for a split bill');
  if(new Set(rawSplits.map(p=>p.method)).size!==rawSplits.length)throw Error('Choose each payment method only once in a split');
  const splitSum=rawSplits.reduce((sum,p)=>sum+p.amount,0);
  if(splitSum!==total)throw Error(`Split payments must equal ${money(total)}`);
  const payments=rawSplits.map(p=>({method:p.method,amount:p.amount}));
  const cashPart=payments.find(p=>p.method==='Cash');
  if(!cashPart)return {payment:'Split',payments,tendered:total,change:0};
  const tendered=cashTendered??cashPart.amount;
  if(tendered<cashPart.amount)throw Error('Cash received must cover the Cash split amount');
  return {payment:'Split',payments,tendered,change:tendered-cashPart.amount};
 }
 if(payment==='Cash'){
  const tendered=cashTendered??Math.max(fallbackCashTendered??total,total);
  if(tendered<total)throw Error('Cash received must cover the total');
  return {payment:'Cash',tendered,change:tendered-total};
 }
 return {payment,tendered:total,change:0};
}
export function checkout(s:State,session:Session,raw:Checkout,demo:boolean):Order{
 const input=checkoutSchema.parse(raw),existing=s.orders.find(o=>o.key===input.key);if(existing)return existing;
 const variants=input.lines.map(l=>l.id+JSON.stringify(Object.entries(l.choices||{}).sort()));
 if(new Set(variants).size!==input.lines.length)throw Error('Duplicate cart lines');
 const lines=input.lines.map(l=>{const item=s.items.find(p=>p.id===l.id);if(!item?.available)throw Error('An item is no longer available');const options=item.options||[],choices=l.choices||{};if(Object.keys(choices).length!==options.length||options.some(o=>!o.values.includes(choices[o.name])))throw Error(`Choose all options for ${item.name}`);const selection=options.map(o=>`${o.name}: ${choices[o.name]}`).join('; ');const snap=structuredClone(item);delete snap.photo;return {...snap,qty:l.qty,notes:[selection,l.notes].filter(Boolean).join(' · ')};});
 const totals=calculate(lines,input.discount,s.settings.taxRate,s.settings.rounding,resolveTaxMode(s.settings));
 const settled=resolveOrderPayment(input.payment,input.payments,totals.total,input.tendered);
 const created=new Date().toISOString(),dailyToken=nextDailyToken(s.orders,created);
 if(dailyTokenTaken(s.orders,localDate(created),dailyToken))throw Error('Daily token already used');
 const order:Order={id:crypto.randomUUID(),reference:nextBillReference(s,created),key:input.key,created,state:'paid',type:input.type,token:input.token,dailyToken,payment:settled.payment,...(settled.payments?{payments:settled.payments}:{}),tendered:settled.tendered,change:settled.change,lines,totals,settings:structuredClone(s.settings),...(session.role==='admin'?{adminSale:true}:{})};
 s.orders.unshift(order);
 // Two identical customer bills; add a price-free kitchen ticket when enabled in Settings.
 const enqueue=(kind:'counter'|'kitchen',index=0)=>{let state:Job['state']=demo?'preview':'queued';if(demo&&input.simulation==='unknown')state='unknown';else if(demo&&(input.simulation==='both-fail'||(input.simulation==='kitchen-failure'&&index===1)))state='failed';s.jobs.push({id:crypto.randomUUID(),orderId:order.id,kind,state,printer:kind==='kitchen'?(s.settings.sharedPrinter?s.settings.counter:(s.settings.kitchen||s.settings.counter)):s.settings[kind],copy:false,reason:'',attempts:[]});};
 for(let i=0;i<2;i++)enqueue('counter',i);
 if(s.settings.enableKOT)enqueue('kitchen',0);
 audit(s,session,'checkout',order.id);return order;
}
export function saveItem(s:State,session:Session,input:Item){
 const item=itemSchema.parse(input);if(!s.categories.includes(item.category))throw Error('Choose a valid category');
 const i=s.items.findIndex(p=>p.id===item.id);
 if(i<0){s.items.push(item);audit(s,session,'menu',item.id);return;}
 requireAdmin(session);s.items[i]=item;audit(s,session,'menu',item.id);
}
export function deleteItem(s:State,session:Session,id:string){
 requireAdmin(session);
 const i=s.items.findIndex(p=>p.id===id);
 if(i<0)throw Error('Product not found');
 const removed=s.items[i];
 s.items.splice(i,1);
 audit(s,session,'menu-delete',id,removed.name);
}
export function deleteCategory(s:State,session:Session,name:string){
 requireAdmin(session);
 if(!s.categories.includes(name))throw Error('Category not found');
 if(s.items.some(i=>i.category===name))throw Error('Move or remove items in this category before deleting it');
 s.categories=s.categories.filter(c=>c!==name);
 audit(s,session,'category-delete',name);
}
export function saveSettings(s:State,session:Session,input:Settings){requireAdmin(session);s.settings=settingsSchema.parse(input);audit(s,session,'settings','shop');}
export function saveExpense(s:State,session:Session,input:Expense){
 requireAdmin(session);
 const expense=expenseSchema.parse(input);
 const list=expensesOf(s);
 const i=list.findIndex(row=>row.id===expense.id);
 if(i<0)list.unshift(expense);else list[i]=expense;
 s.expenses=list;
 audit(s,session,'expense',expense.id,expense.category);
}
export function deleteExpense(s:State,session:Session,id:string){
 requireAdmin(session);
 if(!id.trim())throw Error('Expense not found');
 const list=expensesOf(s);
 const next=list.filter(row=>row.id!==id);
 if(next.length===list.length)throw Error('Expense not found');
 s.expenses=next;
 audit(s,session,'expense-delete',id);
}
export function cancel(s:State,session:Session,id:string,reason:string){if(!reason.trim()||reason.length>300)throw Error('Enter a cancellation reason (1–300 characters)');const order=s.orders.find(o=>o.id===id);if(!order||order.state!=='paid')throw Error('Order cannot be cancelled');order.state='cancelled';order.reason=reason;audit(s,session,'cancel',id,reason);}
function snapMenuLine(s:State,line:{id:string;qty:number;choices?:Record<string,string>;notes?:string}):Order['lines'][number]{
 const item=s.items.find(p=>p.id===line.id);if(!item?.available)throw Error('An item is no longer available');
 const options=item.options||[],choices=line.choices||{};
 if(Object.keys(choices).length!==options.length||options.some(o=>!o.values.includes(choices[o.name])))throw Error(`Choose all options for ${item.name}`);
 const selection=options.map(o=>`${o.name}: ${choices[o.name]}`).join('; ');
 const snap=structuredClone(item);delete snap.photo;
 return {...snap,qty:line.qty,notes:[selection,line.notes].filter(Boolean).join(' · ')};
}
function lineFingerprint(line:Pick<Order['lines'][number],'id'|'qty'|'price'|'notes'>){return `${line.id}|${line.qty}|${line.price}|${line.notes||''}`;}
/** Correction of a paid bill (admin or cashier): qty, replace/add items, payment — same CW number, then print corrected copies. */
export function amendOrder(s:State,session:Session,raw:AmendOrder,demo:boolean):Order{
 const input=amendOrderSchema.parse(raw);
 const order=s.orders.find(o=>o.id===input.id);
 if(!order||order.state!=='paid')throw Error('Only a paid bill can be edited');
 const nextLines:Order['lines']=[];
 for(const row of input.lines){
  if(row.keepIndex!==undefined){
   const current=order.lines[row.keepIndex];
   if(!current)throw Error('Invalid bill line');
   const notes=row.notes!==undefined?row.notes.trim():current.notes;
   nextLines.push(row.qty===current.qty&&notes===current.notes?current:{...current,qty:row.qty,notes});
   continue;
  }
  nextLines.push(snapMenuLine(s,{id:row.id!,qty:row.qty,choices:row.choices,notes:row.notes}));
 }
 const variants=nextLines.map(l=>l.id+JSON.stringify((l.notes||'')));
 if(new Set(variants).size!==nextLines.length)throw Error('Duplicate cart lines');
 const payment=input.payment||order.payment;
 const rawSplits=payment==='Split'?(input.payments??order.payments):undefined;
 const orderType=input.type||order.type;
 const orderToken=input.token!==undefined?input.token:(orderType==='Takeaway'&&order.type!=='Takeaway'?String(order.dailyToken||nextDailyToken(s.orders,order.created)):order.token);
 const discount=Math.min(order.totals.discount,nextLines.reduce((sum,line)=>sum+line.price*line.qty,0));
 const totals=calculate(nextLines,discount,order.settings.taxRate,order.settings.rounding,resolveTaxMode(order.settings));
 const settled=resolveOrderPayment(payment,rawSplits,totals.total,input.tendered,order.tendered);
 const beforeSig=order.lines.map(lineFingerprint).join(';')+`|${order.payment}|${JSON.stringify(order.payments||[])}|${order.type}|${order.token}`;
 const afterSig=nextLines.map(lineFingerprint).join(';')+`|${settled.payment}|${JSON.stringify(settled.payments||[])}|${orderType}|${orderToken}`;
 if(beforeSig===afterSig)throw Error('Change an item, quantity, or payment before saving');
 order.lines=nextLines;
 order.totals=totals;
 order.type=orderType;
 order.token=orderToken;
 order.payment=settled.payment;
 if(settled.payments)order.payments=settled.payments;
 else delete order.payments;
 order.tendered=settled.tendered;
 order.change=settled.change;
 order.amendedAt=new Date().toISOString();
 order.amendReason=input.reason.trim();
 for(let i=0;i<2;i++){
  const state:Job['state']=demo?'preview':'queued';
  s.jobs.push({id:crypto.randomUUID(),orderId:order.id,kind:'counter',state,printer:s.settings.counter,copy:true,reason:order.amendReason,attempts:[]});
 }
 audit(s,session,'amend',order.id,order.amendReason);
 return order;
}
export function preparePrint(s:State,session:Session,id:string,reason=''):Job{
 const job=s.jobs.find(j=>j.id===id);if(!job)throw Error('Print job not found');if(job.state==='submitting')throw Error('Print submission is in progress');
 if(job.state==='queued'||job.state==='failed')return job;
 requireAdmin(session);if(!reason.trim()||reason.length>300)throw Error('Confirm printer review and provide a reprint reason');
 const copy:Job={...structuredClone(job),id:crypto.randomUUID(),state:'queued',copy:true,reason,attempts:[]};s.jobs.push(copy);audit(s,session,'reprint',copy.id,reason);return copy;
}
