import {describe,it,expect} from 'vitest';
import {billDayKey,billHistoryByDay,billRangeLabel,formatBillNumber,calculate,kitchenTicket,csvCell,report,localDate,localMonth,nextDailyToken,dailyTokenTaken,tokenHistoryByDay,monthlyOrderTotals,monthlyPnL,dailyPnL,servedContents,cashierBusinessDayBounds,inCashierBusinessDay,padBillSequence} from '../src/domain/model';
import {initialState} from '../src/domain/seed';
import {checkout,cancel,amendOrder,saveItem,saveSettings,saveExpense,deleteExpense,preparePrint} from '../src/application/engine';
import {expenseBillHtml,receiptHtml} from '../src/domain/receipt';
const admin={username:'admin',role:'admin' as const},cashier={username:'cashier',role:'cashier' as const};
const input=()=>({key:crypto.randomUUID(),lines:[{id:'cw-fried-chicken-wings-1-pc',qty:2,notes:'No onions'}],discount:0,type:'Takeaway' as const,token:'01',payment:'Cash' as const,tendered:30000});
const todayBill=(n:number)=>`CW-${billDayKey(localDate(new Date().toISOString()))}-${padBillSequence(n)}`;
describe('billing rules',()=>{
 it('calculates integer paise, discount, exclusive tax and rounding',()=>{expect(calculate([{price:12000,qty:2}],4000,5,'paise')).toEqual({subtotal:24000,discount:4000,tax:1000,rounding:0,total:21000});expect(calculate([{price:1055,qty:1}],0,0,'rupee')).toMatchObject({total:1100,rounding:45});});
 it('rejects invalid quantities, prices and excessive discounts',()=>{for(const qty of [0,-1,1.1,1000,NaN])expect(()=>calculate([{price:10,qty}],0,0,'paise')).toThrow();expect(()=>calculate([{price:-1,qty:1}],0,0,'paise')).toThrow();expect(()=>calculate([{price:10,qty:1}],11,0,'paise')).toThrow();});
 it('saves exactly one order and two jobs for duplicate request keys',()=>{const s=initialState(),i=input();const first=checkout(s,admin,i,true),second=checkout(s,admin,i,true);expect(first.id).toBe(second.id);expect(s.orders).toHaveLength(1);expect(s.jobs).toHaveLength(2);expect(first.change).toBe(18000);});
 it('queues two identical customer bills and no kitchen ticket',()=>{const s=initialState();checkout(s,admin,input(),true);expect(s.jobs).toHaveLength(2);expect(s.jobs.map(j=>j.kind)).toEqual(['counter','counter']);expect(s.jobs.every(j=>!j.copy)).toBe(true);s.settings.sharedPrinter=true;s.settings.counter='Counter';s.settings.kitchen='Counter';checkout(s,admin,{...input(),key:crypto.randomUUID()},true);expect(s.jobs.filter(j=>j.orderId===s.orders[0].id).map(j=>j.kind)).toEqual(['counter','counter']);});
 it('rejects empty carts and underpaid cash',()=>{const s=initialState();expect(()=>checkout(s,admin,{...input(),lines:[]},true)).toThrow();expect(()=>checkout(s,admin,{...input(),tendered:0},true)).toThrow();expect(s.orders).toHaveLength(0);});
 it('keeps historical price and shop snapshots',()=>{const s=initialState(),o=checkout(s,admin,input(),true);saveItem(s,admin,{...s.items[0],price:90000});saveSettings(s,admin,{...s.settings,shop:'New name'});expect(o.lines[0].price).toBe(6000);expect(o.settings.shop).toBe('The Chef Warriors');});
 it('produces price-free kitchen payload and escapes receipt content',()=>{const s=initialState();s.items[0].name='<script>Bad</script>';const o=checkout(s,admin,input(),true),kot=JSON.stringify(kitchenTicket(o));for(const word of ['price','tax','total','discount','payment','tendered'])expect(kot).not.toContain(word);const html=receiptHtml(o,'kitchen');expect(html).not.toContain('<script>');expect(html).not.toContain('₹');expect(html).toContain(formatBillNumber(o.reference));expect(html).toContain('CW-0001');expect(html).toContain('No onions');});
 it('prints a customer bill with shop header, order number, service type and no zero clutter',()=>{
  const s=initialState();
  const takeaway=checkout(s,admin,input(),true);
  const takeawayHtml=receiptHtml(takeaway,'counter');
  expect(takeawayHtml).toContain('THE CHEF WARRIORS');
  expect(takeawayHtml).toContain(`ORDER NO : ${formatBillNumber(takeaway.reference)}`);
  expect(takeawayHtml).toContain('ORDER NO : CW-0001');
  expect(takeawayHtml).toContain('TAKEAWAY');
  expect(takeawayHtml).toContain('>ITEM<');
  expect(takeawayHtml).toContain('>QTY<');
  expect(takeawayHtml).toContain('class="qty">2<');
  expect(takeawayHtml).toContain('SUBTOTAL');
  expect(takeawayHtml).toContain('TOTAL');
  expect(takeawayHtml).toContain('Thank you. Visit us again!');
  expect(takeawayHtml).not.toContain('Discount');
  expect(takeawayHtml).not.toContain('Tax (');
  expect(takeawayHtml).not.toContain('Cash recorded');
  expect(takeawayHtml).not.toContain('<script>');
  const dineIn=checkout(s,admin,{...input(),key:crypto.randomUUID(),type:'Dine-in',token:'05'},true);
  const dineInHtml=receiptHtml(dineIn,'counter');
  expect(dineInHtml).toContain('DINE-IN · 05');
  expect(dineInHtml).not.toContain('TAKEAWAY');
 });
 it('marks admin-created bills with a lone * on the first line, including reprints',()=>{
  const s=initialState();
  const adminOrder=checkout(s,admin,input(),true);
  const cashierOrder=checkout(s,cashier,{...input(),key:crypto.randomUUID()},true);
  expect(adminOrder.adminSale).toBe(true);
  expect(cashierOrder.adminSale).toBeUndefined();
  const adminBill=receiptHtml(adminOrder,'counter');
  const adminReprint=receiptHtml(adminOrder,'counter',true);
  const adminKitchen=receiptHtml(adminOrder,'kitchen');
  const cashierBill=receiptHtml(cashierOrder,'counter');
  expect(adminBill).toMatch(/<body>\s*<p class="admin-mark">\*<\/p>/);
  expect(adminReprint).toMatch(/<body>\s*<p class="admin-mark">\*<\/p>/);
  expect(adminKitchen).toMatch(/<body>\s*<p class="admin-mark">\*<\/p>/);
  expect(cashierBill).not.toContain('admin-mark');
  expect(cashierBill).not.toMatch(/<body>\s*<p class="admin-mark">/);
 });
 it('prints an expense bill for the selected day or month',()=>{
  const s=initialState();
  const html=expenseBillHtml({
   settings:s.settings,
   periodLabel:'Day · Today',
   expenses:[{category:'Grocery',note:'Vegetables, Spices',amount:12000,date:'2026-11-11'},{category:'Oil',note:'Cooking Oil 1 L',amount:8000,date:'2026-11-11'}],
   sales:78000,
   expenseTotal:20000,
   net:58000,
   printedAt:'2026-11-11T13:10:29.000Z'
  });
  expect(html).toContain('THE CHEF WARRIORS');
  expect(html).toContain('EXPENSE BILL');
  expect(html).toContain('@page{size:80mm auto;margin:0}');
  expect(html).toContain('Day · Today');
  expect(html).toContain('S.NO');
  expect(html).toContain('ITEM / CATEGORY');
  expect(html).toContain('Grocery');
  expect(html).toContain('Vegetables, Spices');
  expect(html).toContain('TOTAL EXPENSES');
  expect(html).toContain('TOTAL SALES');
  expect(html).toContain('NET PROFIT');
  expect(html).not.toContain('Thank you. Visit us again!');
  expect(html).not.toContain('<script>');
 });
 it('keeps discount and tax on the customer bill when they apply',()=>{const s=initialState();s.settings.taxRate=5;const o=checkout(s,admin,{...input(),discount:4000},true);const html=receiptHtml(o,'counter');expect(html).toContain('Discount');expect(html).toContain('Tax (5%)');expect(html).toContain('TOTAL');});
 it('fits 80mm with right safety pad and 58mm with tighter item column',()=>{
  const s=initialState();
  const order80=checkout(s,admin,input(),true);
  const html80=receiptHtml(order80,'counter');
  expect(html80).toContain('@page{size:80mm auto;margin:0}');
  expect(html80).toContain('padding:2mm 5mm 2mm 2.5mm');
  expect(html80).toContain('width:46%');
  expect(html80).toContain('width:22%');
  s.settings.width='58';
  const order58=checkout(s,admin,{...input(),key:crypto.randomUUID()},true);
  const html58=receiptHtml(order58,'counter');
  expect(html58).toContain('@page{size:58mm auto;margin:0}');
  expect(html58).toContain('padding:2mm 1.5mm 2mm 1.5mm');
  expect(html58).toContain('width:42%');
  expect(html58).toContain('width:23%');
 });
 it('excludes cancellations and reconciles payments',()=>{const s=initialState();const a=checkout(s,admin,input(),true);checkout(s,admin,{...input(),payment:'UPI'},true);cancel(s,admin,a.id,'Customer changed mind');const r=report(s.orders);expect(r.sales).toBe(12000);expect(r.cancelled).toBe(12000);expect(r.payments.reduce((sum,p)=>sum+p.total,0)).toBe(r.sales);});
 it('enforces service permissions and required reasons',()=>{const s=initialState(),o=checkout(s,cashier,input(),true);expect(()=>cancel(s,cashier,o.id,'Reason')).toThrow();expect(()=>cancel(s,admin,o.id,'')).toThrow();expect(()=>saveItem(s,cashier,s.items[0])).toThrow();expect(()=>saveSettings(s,cashier,s.settings)).toThrow();});
 it('allows cashiers to add products but not edit existing ones',()=>{
  const s=initialState(),added={id:crypto.randomUUID(),name:'Cashier Special',category:s.categories[0],price:9900,available:true,image:5};
  saveItem(s,cashier,added);
  expect(s.items.some(item=>item.id===added.id&&item.name==='Cashier Special')).toBe(true);
  expect(()=>saveItem(s,cashier,{...added,price:11000})).toThrow();
  expect(()=>saveItem(s,cashier,{...s.items[0],price:s.items[0].price+100})).toThrow();
 });
 it('retries only failed job; unknown needs reviewed copy',()=>{const s=initialState();checkout(s,admin,{...input(),simulation:'kitchen-failure'},true);expect(s.jobs[0].state).toBe('preview');const j=preparePrint(s,cashier,s.jobs[1].id);expect(j.id).toBe(s.jobs[1].id);expect(s.jobs).toHaveLength(2);s.jobs[1].state='unknown';expect(()=>preparePrint(s,admin,j.id)).toThrow();const copy=preparePrint(s,admin,j.id,'Checked printer; no ticket');expect(copy.copy).toBe(true);expect(s.orders).toHaveLength(1);expect(s.jobs).toHaveLength(3);});
 it('escapes spreadsheet formulas',()=>{expect(csvCell('=CMD()')).toBe('"\'=CMD()"');expect(csvCell(' hello')).toBe('" hello"');expect(csvCell('a"b')).toBe('"a""b"');});
 it('prints chosen combo items and omits unused alternatives',()=>{
  const s=initialState(),item=s.items.find(i=>i.name==='Birthday Combo — Medium Load')!;
  const o=checkout(s,admin,{...input(),lines:[{id:item.id,qty:1,notes:'',choices:{'Grill or BBQ':'Grill','Rice or noodles':'Noodles'}}],tendered:54000},true);
  const html=receiptHtml(o,'counter'),served=servedContents(o.lines[0]);
  expect(o.reference).toBe(todayBill(1));expect(o.totals.total).toBe(54000);
  expect(served.contents).toEqual(['Half Grill (1)','Fried Chicken Shawarma (1)','Fried Chicken Burger (1)','Fried Chicken Sandwich (1)','Noodles (1)']);
  expect(html).toContain('Half Grill (1)');expect(html).toContain('Fried Chicken Shawarma (1)');expect(html).toContain('Noodles (1)');
  expect(html).not.toContain('(or)');expect(html).not.toContain('Grill or BBQ:');expect(html).not.toContain('BBQ (1)');
  const kot=kitchenTicket(o);expect(kot.items[0].contents).toContain('Half Grill (1)');expect(kot.items[0].contents).not.toContain('(or)');
 });
 it('splits two rice/noodles picks on a top-load combo',()=>{
  const s=initialState(),item=s.items.find(i=>i.name==='Birthday Combo — Top Load')!;
  const o=checkout(s,admin,{...input(),lines:[{id:item.id,qty:1,notes:'',choices:{'Grill or BBQ':'BBQ','First rice/noodles':'Rice','Second rice/noodles':'Noodles'}}],tendered:100000},true);
  expect(servedContents(o.lines[0]).contents).toEqual(['Full BBQ (1)','Fried Chicken Shawarma (2)','Fried Chicken Burger (2)','Fried Chicken Sandwich (2)','Rice (1)','Noodles (1)']);
 });
 it('assigns a daily token from 1 and daily bill numbers from 1',()=>{
  const s=initialState(),first=checkout(s,admin,input(),true),second=checkout(s,admin,{...input(),key:crypto.randomUUID()},true);
  expect(first.reference).toBe(todayBill(1));expect(second.reference).toBe(todayBill(2));
  expect(first.token).toBe('01');expect(second.token).toBe('01');
  expect(first.dailyToken).toBe(1);expect(second.dailyToken).toBe(2);
  expect(s.sequence).toBe(2);
  const bills=billHistoryByDay(s.orders);
  expect(bills).toHaveLength(1);
  expect(billRangeLabel(bills[0].first,bills[0].last)).toBe('CW-0001–CW-0002');
 });
 it('heals a lagging invoice sequence so checkout never reuses a bill number the same day',()=>{
  const s=initialState();
  const first=checkout(s,admin,input(),true);
  expect(first.reference).toBe(todayBill(1));
  s.sequence=0;
  const next=checkout(s,admin,{...input(),key:crypto.randomUUID()},true);
  expect(next.reference).toBe(todayBill(2));
  expect(s.sequence).toBe(2);
 });
 it('amends a paid bill quantity without changing invoice number or breaking cancel',()=>{
  const s=initialState();
  const order=checkout(s,admin,input(),true);
  expect(order.lines[0].qty).toBe(2);
  const beforeJobs=s.jobs.length;
  const corrected=amendOrder(s,admin,{id:order.id,reason:'Customer wants 1 instead of 2',lines:[{keepIndex:0,qty:1}]},true);
  expect(corrected.reference).toBe(order.reference);
  expect(corrected.lines).toHaveLength(1);
  expect(corrected.lines[0].qty).toBe(1);
  expect(corrected.totals.total).toBe(6000);
  expect(corrected.amendedAt).toBeTruthy();
  expect(s.jobs.length).toBe(beforeJobs+2);
  expect(()=>amendOrder(s,cashier,{id:order.id,reason:'No',lines:[{keepIndex:0,qty:1}]},true)).toThrow(/Administrator/);
  cancel(s,admin,order.id,'Customer left');
  expect(order.state).toBe('cancelled');
  expect(()=>amendOrder(s,admin,{id:order.id,reason:'Too late',lines:[{keepIndex:0,qty:1}]},true)).toThrow(/paid bill/);
 });
 it('amends a paid bill by replacing an item and changing payment',()=>{
  const s=initialState();
  const order=checkout(s,admin,{...input(),payment:'UPI',tendered:0},true);
  const replacement=s.items.find(item=>item.id!==order.lines[0].id&&item.available&&!(item.options||[]).length)!;
  const corrected=amendOrder(s,admin,{id:order.id,reason:'Replaced item and switched to Cash',payment:'Cash',lines:[{id:replacement.id,qty:1}]},true);
  expect(corrected.reference).toBe(order.reference);
  expect(corrected.payment).toBe('Cash');
  expect(corrected.lines).toHaveLength(1);
  expect(corrected.lines[0].id).toBe(replacement.id);
  expect(corrected.lines[0].qty).toBe(1);
  expect(corrected.totals.total).toBe(replacement.price);
  expect(corrected.tendered).toBeGreaterThanOrEqual(corrected.totals.total);
  expect(corrected.change).toBe(corrected.tendered-corrected.totals.total);
 });
 it('resets the daily token and bill number each local day and keeps the monthly order total',()=>{
  const s=initialState(),first=checkout(s,admin,input(),true);
  expect(first.reference).toBe(todayBill(1));
  const yesterday=new Date();yesterday.setDate(yesterday.getDate()-1);
  first.created=yesterday.toISOString();
  first.reference=`CW-${billDayKey(localDate(yesterday.toISOString()))}-0001`;
  const second=checkout(s,admin,{...input(),key:crypto.randomUUID()},true);
  expect(second.dailyToken).toBe(1);expect(second.reference).toBe(todayBill(1));
  expect(formatBillNumber(second.reference)).toBe('CW-0001');
  const lastMonth=new Date();lastMonth.setMonth(lastMonth.getMonth()-1);
  first.created=lastMonth.toISOString();
  const days=tokenHistoryByDay(s.orders),months=monthlyOrderTotals(s.orders);
  expect(days).toHaveLength(2);expect(days.every(row=>row.first===1&&row.count===1)).toBe(true);
  expect(months.reduce((sum,row)=>sum+row.count,0)).toBe(2);
  expect(months.find(row=>row.month===localMonth(second.created))?.count).toBe(1);
  expect(months.find(row=>row.month===localMonth(first.created))?.count).toBe(1);
 });
 it('blocks a duplicate daily token on the same day',()=>{
  const now=new Date().toISOString(),day=localDate(now);
  expect(nextDailyToken([])).toBe(1);
  expect(nextDailyToken([{created:now,dailyToken:1},{created:now,dailyToken:2}])).toBe(3);
  expect(nextDailyToken([{created:now,dailyToken:50},{created:'2000-01-01T12:00:00',dailyToken:9}])).toBe(51);
  expect(dailyTokenTaken([{created:now,dailyToken:1}],day,1)).toBe(true);
  expect(dailyTokenTaken([{created:now,dailyToken:1}],day,2)).toBe(false);
  expect(dailyTokenTaken([{created:'2000-01-01T12:00:00',dailyToken:1}],day,1)).toBe(false);
 });
 it('scopes cashier history to noon through 2 AM',()=>{
  const at=(y:number,m:number,d:number,h:number,min=0)=>new Date(y,m-1,d,h,min,0,0);
  const iso=(value:Date)=>value.toISOString();
  const monNoon=at(2026,3,9,12),monEvening=at(2026,3,9,20),tue0130=at(2026,3,10,1,30),tue0200=at(2026,3,10,2),tue1000=at(2026,3,10,10),tue1500=at(2026,3,10,15);
  expect(cashierBusinessDayBounds(tue0130).start.getTime()).toBe(monNoon.getTime());
  expect(cashierBusinessDayBounds(tue0130).end.getTime()).toBe(tue0200.getTime());
  expect(inCashierBusinessDay(iso(monEvening),tue0130)).toBe(true);
  expect(inCashierBusinessDay(iso(tue0130),tue0130)).toBe(true);
  expect(inCashierBusinessDay(iso(monEvening),tue0200)).toBe(false);
  expect(inCashierBusinessDay(iso(monEvening),tue1000)).toBe(false);
  expect(inCashierBusinessDay(iso(tue1500),tue1500)).toBe(true);
  expect(inCashierBusinessDay(iso(monEvening),tue1500)).toBe(false);
  expect(cashierBusinessDayBounds(tue1000).start.getTime()).toBe(at(2026,3,10,12).getTime());
 });
 it('lets admin record expenses and computes monthly sales minus expenses',()=>{
  const s=initialState(),order=checkout(s,admin,input(),true);
  const month=localMonth(order.created);
  const expense={id:crypto.randomUUID(),date:`${month}-15`,amount:5000,category:'Stock / ingredients',note:'Oil'};
  saveExpense(s,admin,expense);
  expect(s.expenses).toHaveLength(1);
  expect(monthlyPnL(s.orders,s.expenses,month)).toEqual({month,sales:12000,expenses:5000,net:7000});
  const otherMonth=month.endsWith('01')?`${month.slice(0,5)}02`:`${month.slice(0,5)}01`;
  expect(monthlyPnL(s.orders,s.expenses,otherMonth)).toEqual({month:otherMonth,sales:0,expenses:0,net:0});
  expect(()=>saveExpense(s,cashier,expense)).toThrow();
  deleteExpense(s,admin,expense.id);
  expect(s.expenses).toHaveLength(0);
  expect(monthlyPnL(s.orders,s.expenses,month).net).toBe(12000);
 });
 it('computes day-wise sales minus expenses with today-style empty other days',()=>{
  const s=initialState(),order=checkout(s,admin,input(),true);
  const day=localDate(order.created);
  const expense={id:crypto.randomUUID(),date:day,amount:2000,category:'Gas'};
  saveExpense(s,admin,expense);
  expect(dailyPnL(s.orders,s.expenses,day)).toEqual({day,sales:12000,expenses:2000,net:10000});
  expect(dailyPnL(s.orders,s.expenses,'2000-01-01')).toEqual({day:'2000-01-01',sales:0,expenses:0,net:0});
 });
});
