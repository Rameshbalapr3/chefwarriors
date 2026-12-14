import {displayLineName,formatBillNumber,money,kitchenTicket,servedContents,type Expense,type Order,type Settings} from './model';
export const escapeHtml=(s:unknown)=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function billWhen(iso:string){
 const d=new Date(iso);
 const date=d.toLocaleDateString('en-GB');
 const time=d.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}).toUpperCase();
 return {date,time};
}
function billAddress(address:string){return address.replace(/-(\d{3,})/g,' - $1');}
function wrapItemName(name:string){
 const e=escapeHtml,words=name.trim().split(/\s+/);
 return words.length>=3?`${e(words.slice(0,2).join(' '))}<br>${e(words.slice(2).join(' '))}`:e(name);
}
/** 80mm rolls clip ~right edge; 58mm needs tighter columns (not stretched item gap). */
function thermalPad(widthMm:string){return widthMm==='58'?{left:'1.5mm',right:'1.5mm'}:{left:'2.5mm',right:'5mm'};}
function billTableCss(widthMm:string){
 /* 58: pull QTY/RATE/TOTAL left (less empty ITEM gap). 80: give money cols room so TOTAL is not clipped. */
 const noRepeat='thead{display:table-row-group}';
 return widthMm==='58'
  ?`${noRepeat}table{width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}th{text-align:left;padding:0 1px 6px;font-size:10px;border-bottom:1px dashed #111}th.qty,td.qty{text-align:center;white-space:nowrap;width:12%;vertical-align:bottom}th.num,td.num{text-align:right;white-space:nowrap;width:23%;vertical-align:bottom}td{padding:6px 1px;vertical-align:top;border:none}.item{width:42%;padding-right:2px;overflow-wrap:anywhere}`
  :`${noRepeat}table{width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px}th{text-align:left;padding:0 2px 8px;font-size:11px;border-bottom:1px dashed #111}th.qty,td.qty{text-align:center;white-space:nowrap;width:10%;vertical-align:bottom}th.num,td.num{text-align:right;white-space:nowrap;width:22%;vertical-align:bottom}td{padding:7px 2px;vertical-align:top;border:none}.item{width:46%;padding-right:3px;overflow-wrap:anywhere}`;
}
function documentHtml(widthMm:string,css:string,inner:string,mode:'receipt'|'thermal'='receipt'){
 const pad=thermalPad(widthMm);
 // Most 3-inch (80mm) thermal printers like TVS RP 3230 have a 72mm print head; 75mm body minus L/R padding sits balanced without clipping TOTAL.
 const bodyWidth=widthMm==='80'?'75':widthMm;
 const page=mode==='thermal'
  ?`@page{size:${widthMm}mm auto;margin:0}html,body{width:${bodyWidth}mm!important;max-width:${bodyWidth}mm!important;min-width:0;margin:0!important;padding:0;overflow-x:hidden}body{box-sizing:border-box;padding:2mm ${pad.right} 2mm ${pad.left}}`
  :`@page{size:${widthMm}mm auto;margin:3mm}`;
 return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${page}${css}</style></head><body>${inner}</body></html>`;
}
function orderDocumentHtml(order:Order,css:string,inner:string){
 return documentHtml(order.settings.width,css,inner,'thermal');
}
export function receiptHtml(order:Order,kind:'counter'|'kitchen',copy=false){
 const e=escapeHtml;
 /* Admin-created sales only: a lone * on the first printed line (original + reprints). */
 const adminMark=order.adminSale?'<p class="admin-mark">*</p>':'';
 const adminMarkCss=order.adminSale?'.admin-mark{text-align:center;margin:0 0 4px;font:bold 14px monospace;line-height:1}':'';
 if(kind==='kitchen'){
  const ticket=kitchenTicket(order);
  const body=`<h2>KITCHEN ORDER</h2><p>${e(ticket.type)} · ${e(ticket.token)}</p>${ticket.items.map(l=>`<p><b>${l.qty} × ${e(l.name)}</b><br>${e(l.contents)}<br>${e(l.notes)}</p>`).join('')}`;
  const css=`body{font:12px monospace;color:#000;background:white;width:100%;max-width:100%;margin:0;overflow-wrap:anywhere;overflow-x:hidden}${adminMarkCss}h2{text-align:center;font-size:17px}header{text-align:center;border-bottom:1px dashed;padding:10px 0}footer{text-align:center}`;
  const billNo=formatBillNumber(order.reference);
  return orderDocumentHtml(order,css,`${adminMark}<header>${copy?'<b>REPRINT COPY — CHECK BEFORE PREPARING</b><br>':''}${order.state==='cancelled'?'<b>CANCELLED</b><br>':''}<b>${e(billNo)}</b><br>${e(new Date(order.created).toLocaleString('en-IN'))}</header>${body}<footer>— ${e(billNo)} —</footer>`);
 }
 const shop=e(order.settings.shop.toUpperCase());
 const billNo=formatBillNumber(order.reference);
 const paper=order.settings.width;
 const when=billWhen(order.created);
 const items=order.lines.map(l=>{const served=servedContents(l),extra=[...served.contents,served.note].filter(Boolean).map(text=>`<small>${e(text)}</small>`).join('');return `<tr><td class="item">${wrapItemName(displayLineName(l))}${extra}</td><td class="qty">${l.qty}</td><td class="num">${money(l.price)}</td><td class="num">${money(l.price*l.qty)}</td></tr>`;}).join('');
 const extra=([
  order.totals.discount?['Discount',-order.totals.discount] as const:null,
  order.totals.tax?[`Tax (${order.settings.taxRate}%)`,order.totals.tax] as const:null,
  order.totals.rounding?['Rounding',order.totals.rounding] as const:null
 ].filter(Boolean) as [string,number][]).map(([label,amount])=>`<p class="row"><span>${label}</span><b>${money(amount)}</b></p>`).join('');
 const change=order.change>0?`<p class="thanks">Change ${money(order.change)}</p>`:'';
 const flags=`${order.amendedAt?'<p class="banner"><b>CORRECTED BILL</b></p>':''}${copy?'<p class="banner"><b>REPRINT COPY — CHECK BEFORE PREPARING</b></p>':''}${order.state==='cancelled'?'<p class="banner"><b>CANCELLED</b></p>':''}${order.amendReason?`<p class="banner">${e(order.amendReason)}</p>`:''}`;
 const serviceLabel=order.type==='Dine-in'?`DINE-IN · ${order.token}`:`TAKEAWAY · TOKEN ${order.dailyToken??order.token}`;
 const css=`body{font:${paper==='58'?'11px':'12px'} monospace;color:#000;background:#fff;width:100%;max-width:100%;margin:0;overflow-wrap:anywhere;overflow-x:hidden}${adminMarkCss}h1{font:bold ${paper==='58'?'15px':'17px'} monospace;text-align:center;text-transform:uppercase;margin:4px 0 8px}.meta,.order,.service,.thanks,footer{text-align:center}.meta{margin:0;font-size:${paper==='58'?'11px':'12px'};line-height:1.4}.when{display:flex;justify-content:center;gap:${paper==='58'?'10px':'16px'};margin:0;font-size:${paper==='58'?'11px':'12px'}}.order{margin:10px 0 2px;font-weight:700;font-size:${paper==='58'?'11px':'12px'}}.service{margin:0 0 4px;font-weight:700;font-size:${paper==='58'?'11px':'12px'};letter-spacing:.04em}hr{border:none;border-top:1px dashed #111;margin:8px 0}${billTableCss(paper)}.item small{display:block;font-size:10px;line-height:1.25;margin-top:2px}.row{display:flex;justify-content:space-between;gap:8px;margin:2px 0}.total{display:flex;justify-content:space-between;align-items:baseline;font-weight:700;font-size:${paper==='58'?'15px':'17px'};margin:4px 0}.thanks{margin:10px 0 4px}.banner{text-align:center;margin:0 0 8px;font-size:11px}footer{margin:2px 0 0}`;
 const gstinLine=order.settings.gstin?.trim()?`<br>GSTIN: ${e(order.settings.gstin.trim())}`:'';
 return orderDocumentHtml(order,css,`${adminMark}${flags}<h1>${shop}</h1><p class="meta">${e(billAddress(order.settings.address))}<br>${e(order.settings.phone)}${gstinLine}</p><hr><p class="order">ORDER NO : ${e(billNo)}</p><p class="service">${e(serviceLabel)}</p><p class="when"><span>${e(when.date)}</span><span>${e(when.time)}</span></p><hr><table><thead><tr><th>ITEM</th><th class="qty">QTY</th><th class="num">RATE</th><th class="num">TOTAL</th></tr></thead><tbody>${items}</tbody></table><hr><p class="row"><span>SUBTOTAL</span><b>${money(order.totals.subtotal)}</b></p>${extra}<hr><p class="total"><span>TOTAL</span><b>${money(order.totals.total)}</b></p><hr>${change}<p class="thanks">Thank you. Visit us again!</p><footer>— ${shop} —</footer>`);
}

export type ExpenseBillInput={
 settings:Pick<Settings,'shop'|'address'|'phone'|'width'>;
 periodLabel:string;
 expenses:Pick<Expense,'category'|'note'|'amount'|'date'>[];
 sales:number;
 expenseTotal:number;
 net:number;
 printedAt?:string;
};

/** Thermal expense bill for the selected day or month on the Expenses page. */
export function expenseBillHtml(input:ExpenseBillInput){
 const e=escapeHtml;
 const shop=e(input.settings.shop.toUpperCase());
 const paper=input.settings.width;
 const when=billWhen(input.printedAt||new Date().toISOString());
 const rows=input.expenses.length
  ?input.expenses.map((row,index)=>{
   const detail=row.note?` (${e(row.note)})`:'';
   return `<tr><td class="sno">${index+1}</td><td class="item">${e(row.category)}${detail}</td><td class="qty">1</td><td class="num">${money(row.amount)}</td><td class="num">${money(row.amount)}</td></tr>`;
  }).join('')
  :`<tr><td colspan="5" class="empty">No expenses in this period</td></tr>`;
 const table=paper==='58'
  ?`thead{display:table-row-group}table{width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;font-size:10px}th{text-align:left;padding:0 1px 6px;font-size:9px;border-bottom:1px dashed #111}th.sno,td.sno{width:9%;text-align:center;white-space:nowrap}th.qty,td.qty{text-align:center;white-space:nowrap;width:10%;vertical-align:bottom}th.num,td.num{text-align:right;white-space:nowrap;width:18%;vertical-align:bottom}td{padding:6px 1px;vertical-align:top;border:none}.item{width:45%;padding-right:2px;overflow-wrap:anywhere}`
  :`thead{display:table-row-group}table{width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px}th{text-align:left;padding:0 2px 8px;font-size:10px;border-bottom:1px dashed #111}th.sno,td.sno{width:9%;text-align:center;white-space:nowrap}th.qty,td.qty{text-align:center;white-space:nowrap;width:10%;vertical-align:bottom}th.num,td.num{text-align:right;white-space:nowrap;width:19%;vertical-align:bottom}td{padding:7px 2px;vertical-align:top;border:none}.item{width:43%;padding-right:3px;overflow-wrap:anywhere}`;
 const css=`body{font:${paper==='58'?'11px':'12px'} monospace;color:#000;background:#fff;width:100%;max-width:100%;margin:0;overflow-wrap:anywhere;overflow-x:hidden}h1{font:bold ${paper==='58'?'15px':'17px'} monospace;text-align:center;text-transform:uppercase;margin:4px 0 8px}.meta,.thanks,footer,.title{text-align:center}.meta{margin:0;font-size:${paper==='58'?'11px':'12px'};line-height:1.4}.title{margin:8px 0 4px;font-weight:700;font-size:${paper==='58'?'13px':'14px'};letter-spacing:.04em}.period{text-align:center;margin:0 0 4px;font-size:11px}.when{display:flex;justify-content:center;gap:${paper==='58'?'10px':'16px'};margin:0;font-size:${paper==='58'?'11px':'12px'}}hr{border:none;border-top:1px dashed #111;margin:8px 0}${table}.empty{text-align:center;padding:12px 2px}.row{display:flex;justify-content:space-between;gap:8px;margin:2px 0}.total{display:flex;justify-content:space-between;align-items:baseline;font-weight:700;font-size:${paper==='58'?'15px':'16px'};margin:4px 0}.thanks{margin:10px 0 4px}footer{margin:2px 0 0}`;
 return documentHtml(input.settings.width,css,`<h1>${shop}</h1><p class="meta">${e(billAddress(input.settings.address))}<br>${e(input.settings.phone)}</p><hr><p class="title">EXPENSE BILL</p><p class="period">${e(input.periodLabel)}</p><p class="when"><span>${e(when.date)}</span><span>${e(when.time)}</span></p><hr><table><thead><tr><th class="sno">S.NO</th><th>ITEM / CATEGORY</th><th class="qty">QTY</th><th class="num">RATE</th><th class="num">TOTAL</th></tr></thead><tbody>${rows}</tbody></table><hr><p class="row"><span>TOTAL EXPENSES</span><b>${money(input.expenseTotal)}</b></p><hr><p class="row"><span>TOTAL SALES</span><b>${money(input.sales)}</b></p><p class="row"><span>TOTAL EXPENSES</span><b>${money(input.expenseTotal)}</b></p><p class="total"><span>NET PROFIT</span><b>${money(input.net)}</b></p><hr><footer>— ${shop} —</footer>`,'thermal');
}
