import { z } from 'zod';
const productPhotoPath=/^product-photos\/[a-zA-Z0-9_.-]+\.jpg$/;
const productPhotoDataUrl=/^data:image\/jpeg;base64,[A-Za-z0-9+/=\s]+$/;
const productPhotoHttp=/^https:\/\/\S{8,2000}$/i;
export const itemSchema=z.object({id:z.string().min(1),name:z.string().trim().min(1).max(100),category:z.string().trim().min(1).max(40),price:z.number().int().min(0).max(10000000),available:z.boolean(),image:z.number().int().min(0).max(15),photo:z.string().max(400000).refine(value=>productPhotoPath.test(value)||productPhotoDataUrl.test(value)||productPhotoHttp.test(value),'Use a saved product photo, JPEG upload, or cloud photo URL').optional(),description:z.string().max(800).optional(),options:z.array(z.object({name:z.string().min(1).max(60),values:z.array(z.string().min(1).max(60)).min(1).max(10)})).max(8).optional()});
export type Item=z.infer<typeof itemSchema>;
export const taxModeSchema=z.enum(['none','exclusive','inclusive']);
export type TaxMode=z.infer<typeof taxModeSchema>;
export const settingsSchema=z.object({shop:z.string().trim().min(1).max(80),address:z.string().max(200),phone:z.string().max(30),taxRate:z.number().min(0).max(100),taxMode:taxModeSchema.optional(),rounding:z.enum(['paise','rupee']),width:z.enum(['58','80']),counter:z.string().max(200),kitchen:z.string().max(200),sharedPrinter:z.boolean(),gstin:z.string().trim().max(30).optional(),enableKOT:z.boolean().optional()});
export type Settings=z.infer<typeof settingsSchema>;
export function resolveTaxMode(settings:Pick<Settings,'taxRate'|'taxMode'>):TaxMode{
 if(settings.taxMode==='none')return 'none';
 if(settings.taxRate<=0)return 'none';
 return settings.taxMode||'exclusive';
}
export const PAYMENT_METHODS=['Cash','UPI','Card','Online App'] as const;
export const paymentMethodSchema=z.enum(PAYMENT_METHODS);
export type PaymentMethod=z.infer<typeof paymentMethodSchema>;
export const paymentSplitSchema=z.object({method:paymentMethodSchema,amount:z.number().int().min(1).max(100000000)});
export type PaymentSplit=z.infer<typeof paymentSplitSchema>;
export const checkoutSchema=z.object({key:z.string().min(8).max(100),lines:z.array(z.object({id:z.string(),lineId:z.string().max(100).optional(),choices:z.record(z.string().max(60),z.string().max(60)).optional(),qty:z.number().int().min(1).max(999),notes:z.string().max(300)})).min(1).max(100),discount:z.number().int().min(0).max(100000000),type:z.enum(['Dine-in','Takeaway']),token:z.string().trim().min(1).max(40),payment:z.enum(['Cash','UPI','Card','Online App','Split']),payments:z.array(paymentSplitSchema).min(2).max(4).optional(),tendered:z.number().int().min(0).max(100000000),simulation:z.enum(['preview','kitchen-failure','both-fail','unknown']).optional()});
export type Checkout=z.infer<typeof checkoutSchema>;
/** Correct a paid bill: keep/replace lines, change qty, and optionally change payment. Same invoice number. */
export const amendOrderSchema=z.object({
 id:z.string().min(1),
 reason:z.string().trim().min(1).max(300),
 type:z.enum(['Dine-in','Takeaway']).optional(),
 token:z.string().trim().min(1).max(40).optional(),
 payment:z.enum(['Cash','UPI','Card','Online App','Split']).optional(),
 payments:z.array(paymentSplitSchema).min(2).max(4).optional(),
 tendered:z.number().int().min(0).max(100000000).optional(),
 lines:z.array(z.object({
  keepIndex:z.number().int().min(0).max(99).optional(),
  id:z.string().min(1).optional(),
  qty:z.number().int().min(1).max(999),
  choices:z.record(z.string().max(60),z.string().max(60)).optional(),
  notes:z.string().max(300).optional()
 }).superRefine((row,ctx)=>{
  if(row.keepIndex===undefined&&!row.id)ctx.addIssue({code:'custom',message:'Each line needs keepIndex or product id'});
 })).min(1).max(100)
});
export type AmendOrder=z.infer<typeof amendOrderSchema>;
export type Money={subtotal:number;discount:number;tax:number;rounding:number;total:number};
export type Order={id:string;reference:string;key:string;created:string;state:'paid'|'cancelled';reason?:string;amendedAt?:string;amendReason?:string;adminSale?:boolean;type:Checkout['type'];token:string;dailyToken?:number;payment:Checkout['payment'];payments?:PaymentSplit[];tendered:number;change:number;lines:(Item & {qty:number;notes:string})[];totals:Money;settings:Settings};
export type Job={id:string;orderId:string;kind:'counter'|'kitchen';state:'queued'|'submitting'|'submitted'|'failed'|'unknown'|'preview';printer:string;copy:boolean;reason:string;attempts:{at:string;outcome:string}[]};
export type Role='admin'|'cashier';
export type StaffUser={username:string;role:Role;active:boolean};
export const expenseSchema=z.object({id:z.string().min(1),date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Use YYYY-MM-DD'),amount:z.number().int().min(1).max(100000000),category:z.string().trim().min(1).max(40),note:z.string().trim().max(200).optional()});
export type Expense=z.infer<typeof expenseSchema>;
export const expensePrintInputSchema=z.object({
 periodLabel:z.string().trim().min(1).max(80),
 expenses:z.array(z.object({category:z.string().max(40),note:z.string().max(200).optional(),amount:z.number().int().min(0).max(100000000),date:z.string().max(40)})).max(500),
 sales:z.number().int().min(0).max(100000000),
 expenseTotal:z.number().int().min(0).max(100000000),
 net:z.number().int().min(-100000000).max(100000000),
 printedAt:z.string().max(40).optional()
});
export type ExpensePrintInput=z.infer<typeof expensePrintInputSchema>;
export const desktopStatusSchema=z.object({hostname:z.string().max(120),printers:z.array(z.string().max(200)).max(50),lastSeen:z.string().max(60),appVersion:z.string().max(40).optional()});
export type DesktopStatus=z.infer<typeof desktopStatusSchema>;
export type State={version:1;catalogVersion?:string;items:Item[];categories:string[];orders:Order[];jobs:Job[];settings:Settings;sequence:number;expenses:Expense[];audit:{at:string;actor:string;action:string;record:string;reason:string}[];desktopStatus?:DesktopStatus};
export type Session={role:Role;username:string};
export const money=(paise:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:paise%100?2:0}).format(paise/100);
export function calculate(lines:{price:number;qty:number}[],discount:number,taxRate:number,rounding:Settings['rounding'],taxMode:TaxMode='exclusive'):Money {
 if(!Number.isSafeInteger(discount)||discount<0||!Number.isFinite(taxRate)||taxRate<0||taxRate>100)throw Error('Invalid discount or tax');
 for(const l of lines)if(!Number.isSafeInteger(l.price)||l.price<0||!Number.isInteger(l.qty)||l.qty<1||l.qty>999)throw Error('Invalid price or quantity');
 const gross=lines.reduce((s,l)=>s+l.price*l.qty,0);if(!Number.isSafeInteger(gross)||discount>gross)throw Error('Discount exceeds subtotal');
 const effectiveRate=taxMode==='none'?0:taxRate;
 if(taxMode==='inclusive'&&effectiveRate>0){
  const netGross=gross-discount;
  const tax=Math.round(netGross*effectiveRate/100);
  const subtotal=gross-tax;
  const total=rounding==='rupee'?Math.round(netGross/100)*100:netGross;
  return {subtotal,discount,tax,rounding:total-netGross,total};
 }
 const tax=Math.round((gross-discount)*effectiveRate/100),raw=gross-discount+tax,total=rounding==='rupee'?Math.round(raw/100)*100:raw;
 return {subtotal:gross,discount,tax,rounding:total-raw,total};
}
type ChoiceGroup={name:string;values:string[]};
type ServedLine={description?:string;notes?:string;options?:ChoiceGroup[]};
function wordsOf(value:string){return value.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/).filter(Boolean);}
function namesMatch(a:string,b:string){
 const left=wordsOf(a),right=wordsOf(b);if(!left.length||!right.length)return false;
 if(left.join(' ')===right.join(' '))return true;
 const l=new Set(left),r=new Set(right);
 return left.every(w=>r.has(w))||right.every(w=>l.has(w));
}
function escapeReg(value:string){return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
export function parseLineChoices(notes:string,options?:ChoiceGroup[]){
 if(!notes)return {choices:{} as Record<string,string>,note:''};
 if(!options?.length)return {choices:{} as Record<string,string>,note:notes};
 const choices:Record<string,string>={};
 let rest=notes;
 for(const option of options){
  const match=rest.match(new RegExp(`${escapeReg(option.name)}:\\s*([^;·]+)`));
  if(!match)continue;
  const pick=match[1].trim();
  if(option.values.includes(pick)){choices[option.name]=pick;rest=rest.replace(match[0],'').replace(/^[;·\s]+/, '');}
 }
 return {choices,note:rest.replace(/^[;·\s]+|[;·\s]+$/g,'').trim()};
}
const ALTERNATIVE_SPLIT=/\s*(?:\(or\)|\/|\bor\b)\s*/i;
function hasAlternative(value:string){return ALTERNATIVE_SPLIT.test(value);}
function formatChosenPart(body:string,pick:string){
 const sides=body.split(ALTERNATIVE_SPLIT).map(side=>side.trim());
 if(sides.length!==2)return pick;
 const [left,right]=sides;
 const leftHit=namesMatch(pick,left),rightHit=namesMatch(pick,right);
 if(leftHit&&!rightHit)return left;
 if(rightHit&&/rice/i.test(left)&&/noodles/i.test(`${pick} ${right}`))return left.replace(/rice/ig,right.match(/noodles/i)?right:pick);
 if(rightHit){
  const size=left.match(/^(Full|Half|Quarter)\b/i);
  if(size&&/grill/i.test(left)&&/bbq/i.test(`${pick} ${right}`))return `${size[1]} ${right}`;
  return pick.length>=right.length?pick:right;
 }
 return pick;
}
function optionFitsPart(body:string,option:ChoiceGroup){
 const sides=body.split(ALTERNATIVE_SPLIT).map(side=>side.trim());
 if(sides.length!==2)return false;
 return option.values.some(value=>sides.some(side=>namesMatch(value,side)));
}
export function displayLineName(line:{name:string;notes?:string;options?:ChoiceGroup[]}){
 if(!hasAlternative(line.name)||!line.options?.length)return line.name;
 const {choices}=parseLineChoices(line.notes||'',line.options);
 for(const option of line.options){
  const pick=choices[option.name];
  if(pick&&optionFitsPart(line.name,option))return formatChosenPart(line.name,pick);
 }
 return line.name;
}
export function displayLineNotes(line:{notes?:string;options?:ChoiceGroup[]}){
 const {choices,note}=parseLineChoices(line.notes||'',line.options);
 return [...Object.values(choices),note].filter(Boolean).join(' · ');
}
export function servedContents(line:ServedLine){
 const description=(line.description||'').trim(),{choices,note}=parseLineChoices(line.notes||'',line.options);
 const options=line.options||[];
 if(!description)return {contents:Object.values(choices),note};
 if(!hasAlternative(description)||!options.length||!Object.keys(choices).length)return {contents:[description],note:Object.keys(choices).length?note:line.notes||''};
 const unused=options.map(option=>({...option,pick:choices[option.name],used:false}));
 const contents:string[]=[];
 for(const part of description.split(/\s*\+\s*/).map(piece=>piece.trim()).filter(Boolean)){
  const qty=part.match(/\s*\((\d+)\)\s*$/),body=(qty?part.slice(0,qty.index):part).trim();
  if(!hasAlternative(body)){contents.push(part);continue;}
  const matching=unused.filter(option=>!option.used&&option.pick&&optionFitsPart(body,option));
  if(!matching.length){contents.push(part);continue;}
  matching.forEach(option=>{option.used=true;});
  if(matching.length===1){contents.push(`${formatChosenPart(body,matching[0].pick!)}${qty?` (${qty[1]})`:''}`);continue;}
  const counts=new Map<string,number>();
  for(const option of matching){const label=formatChosenPart(body,option.pick!);counts.set(label,(counts.get(label)||0)+1);}
  for(const [label,count] of counts)contents.push(`${label} (${count})`);
 }
 return {contents,note};
}
export function kitchenTicket(order:Order){return {reference:order.reference,created:order.created,type:order.type,token:order.token,items:order.lines.map(l=>{const served=servedContents(l);return {name:displayLineName(l),qty:l.qty,contents:served.contents.join(', '),notes:served.note};})};}
export function orderPayments(order:Pick<Order,'payment'|'payments'|'totals'>):PaymentSplit[]{
 if(order.payments?.length)return order.payments;
 if(order.payment==='Split')return [];
 return [{method:order.payment,amount:order.totals.total}];
}
export function orderMatchesPayment(order:Pick<Order,'payment'|'payments'>,method:string){
 return method==='all'||order.payment===method||(order.payments?.some(p=>p.method===method)??false);
}
export function formatOrderPayment(order:Pick<Order,'payment'|'payments'>){
 if(order.payment==='Split'&&order.payments?.length)return order.payments.map(p=>`${p.method} ${money(p.amount)}`).join(' + ');
 return order.payment;
}
export function report(orders:Order[]){const paid=orders.filter(o=>o.state==='paid');return {sales:paid.reduce((s,o)=>s+o.totals.total,0),count:paid.length,cancelled:orders.filter(o=>o.state==='cancelled').reduce((s,o)=>s+o.totals.total,0),payments:PAYMENT_METHODS.map(method=>({method,total:paid.reduce((sum,o)=>sum+orderPayments(o).filter(p=>p.method===method).reduce((s,p)=>s+p.amount,0),0)})),items:paid.flatMap(o=>o.lines).reduce<Record<string,number>>((r,l)=>{r[l.name]=(r[l.name]||0)+l.qty;return r;},{})};}
export function csvCell(value:unknown){let s=String(value);if(/^[\s]*[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
export function localDate(value:string){const d=new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
export function localMonth(value:string){return localDate(value).slice(0,7);}
/** Cashier order-history day: 12:00 PM inclusive through 2:00 AM next calendar morning exclusive. */
export function cashierBusinessDayBounds(at:Date|string|number=new Date()){
 const now=new Date(at);
 const minutes=now.getHours()*60+now.getMinutes()+now.getSeconds()/60+now.getMilliseconds()/60000;
 const start=new Date(now);
 if(minutes<2*60)start.setDate(start.getDate()-1);
 start.setHours(12,0,0,0);
 const end=new Date(start);end.setDate(end.getDate()+1);end.setHours(2,0,0,0);
 return {start,end};
}
export function inCashierBusinessDay(created:string,at:Date|string|number=new Date()){
 const {start,end}=cashierBusinessDayBounds(at);
 const time=new Date(created).getTime();
 return time>=start.getTime()&&time<end.getTime();
}
function assignedDailyToken(value:unknown):value is number{return Number.isInteger(value)&&Number(value)>=1;}
export function nextDailyToken(orders:Pick<Order,'created'|'dailyToken'>[],at=new Date().toISOString()){
 const day=localDate(at);let max=0;
 for(const order of orders){if(localDate(order.created)!==day||!assignedDailyToken(order.dailyToken))continue;if(order.dailyToken>max)max=order.dailyToken;}
 return max+1;
}
export function dailyTokenTaken(orders:Pick<Order,'created'|'dailyToken'>[],day:string,token:number){
 return orders.some(order=>localDate(order.created)===day&&order.dailyToken===token);
}
export function tokenHistoryByDay(orders:Pick<Order,'created'|'dailyToken'|'state'>[]){
 const map=new Map<string,{day:string;count:number;cancelled:number;tokens:number[]}>();
 for(const order of orders){
  const day=localDate(order.created),row=map.get(day)||{day,count:0,cancelled:0,tokens:[]};
  row.count++;if(order.state==='cancelled')row.cancelled++;if(assignedDailyToken(order.dailyToken))row.tokens.push(order.dailyToken);map.set(day,row);
 }
 return [...map.values()].map(row=>{const tokens=[...row.tokens].sort((a,b)=>a-b);return {day:row.day,count:row.count,cancelled:row.cancelled,tokens,first:tokens[0],last:tokens[tokens.length-1]};}).sort((a,b)=>b.day.localeCompare(a.day));
}
/** Day-wise bill sequence range for Sales (CW-0001 style). */
export function billHistoryByDay(orders:Pick<Order,'created'|'reference'|'state'>[]){
 const map=new Map<string,{day:string;count:number;cancelled:number;bills:number[]}>();
 for(const order of orders){
  const day=localDate(order.created),row=map.get(day)||{day,count:0,cancelled:0,bills:[]};
  row.count++;
  if(order.state==='cancelled')row.cancelled++;
  const n=billSequenceFromReference(order.reference);
  if(n!=null)row.bills.push(n);
  map.set(day,row);
 }
 return [...map.values()].map(row=>{
  const bills=[...row.bills].sort((a,b)=>a-b);
  return {day:row.day,count:row.count,cancelled:row.cancelled,bills,first:bills[0],last:bills[bills.length-1]};
 }).sort((a,b)=>b.day.localeCompare(a.day));
}
/** Display helper: CW-0001 or CW-0001–CW-0015. */
export function billRangeLabel(first?:number,last?:number){
 if(!first||!last)return '—';
 if(first===last)return `CW-${padBillSequence(first)}`;
 return `CW-${padBillSequence(first)}–CW-${padBillSequence(last)}`;
}
export function monthlyOrderTotals(orders:Pick<Order,'created'>[]){
 const map=new Map<string,{month:string;count:number}>();
 for(const order of orders){const month=localMonth(order.created),row=map.get(month)||{month,count:0};row.count++;map.set(month,row);}
 return [...map.values()].sort((a,b)=>b.month.localeCompare(a.month));
}
/** Highest legacy CW-#### bill number already used, or the stored sequence floor. */
export function highestBillNumber(orders:Pick<Order,'reference'>[],sequence=1000){
 let max=Number.isInteger(sequence)?sequence:1000;
 for(const order of orders){
  const match=/^CW-(\d+)$/i.exec(String(order.reference||''));
  if(match)max=Math.max(max,Number(match[1]));
 }
 return max;
}
/** Daily bill key YYYYMMDD from a local calendar day (YYYY-MM-DD). */
export function billDayKey(day:string){return day.replace(/-/g,'');}
/** Pad daily sequence for CW-0001 style display. */
export function padBillSequence(n:number){return String(Math.max(0,Math.floor(n))).padStart(4,'0');}
/** Parse daily CW-YYYYMMDD-N / CW-YYYYMMDD-0001 or legacy CW-N sequence digit. */
export function billSequenceFromReference(reference:string){
 const daily=/^CW-(\d{8})-(\d+)$/i.exec(String(reference||''));
 if(daily)return Number(daily[2]);
 const legacy=/^CW-(\d+)$/i.exec(String(reference||''));
 return legacy?Number(legacy[1]):null;
}
/**
 * What cashiers see on screen/paper: CW-0001.
 * Stored reference keeps the date (CW-YYYYMMDD-0001) so web↔desktop sync never collides across days.
 */
export function formatBillNumber(reference:string){
 const n=billSequenceFromReference(reference);
 return n==null?String(reference||''):`CW-${padBillSequence(n)}`;
}
/**
 * Next invoice reference — resets like daily token at local midnight.
 * Stored as CW-YYYYMMDD-0001; display via formatBillNumber → CW-0001.
 */
export function nextBillReference(state:Pick<State,'orders'|'sequence'>,at=new Date().toISOString()){
 const key=billDayKey(localDate(at));
 const re=new RegExp(`^CW-${key}-(\\d+)$`,'i');
 let max=0;
 for(const order of state.orders){
  const match=re.exec(String(order.reference||''));
  if(match)max=Math.max(max,Number(match[1]));
 }
 const next=max+1;
 state.sequence=next;
 return `CW-${key}-${padBillSequence(next)}`;
}
/** Calendar-month P&L. Only the selected month counts — a new month starts at 0 for sales/expenses/net. */
export function monthlyPnL(orders:Pick<Order,'created'|'state'|'totals'>[],expenses:Pick<Expense,'date'|'amount'>[],month:string){
 const sales=orders.filter(o=>o.state==='paid'&&localMonth(o.created)===month).reduce((sum,o)=>sum+o.totals.total,0);
 const expenseTotal=expenses.filter(e=>e.date.slice(0,7)===month).reduce((sum,e)=>sum+e.amount,0);
 return {month,sales,expenses:expenseTotal,net:sales-expenseTotal};
}
/** Calendar-day P&L. Only the selected date counts — each new day starts at 0. */
export function dailyPnL(orders:Pick<Order,'created'|'state'|'totals'>[],expenses:Pick<Expense,'date'|'amount'>[],day:string){
 const sales=orders.filter(o=>o.state==='paid'&&localDate(o.created)===day).reduce((sum,o)=>sum+o.totals.total,0);
 const expenseTotal=expenses.filter(e=>e.date===day).reduce((sum,e)=>sum+e.amount,0);
 return {day,sales,expenses:expenseTotal,net:sales-expenseTotal};
}
export function normalizeExpenses(value:unknown):Expense[]{
 if(!Array.isArray(value))return [];
 return value.flatMap(row=>{const parsed=expenseSchema.safeParse(row);return parsed.success?[parsed.data]:[];});
}
