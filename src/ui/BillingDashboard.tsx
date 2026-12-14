import {ReceiptText,ChartNoAxesCombined} from 'lucide-react';
import {useState} from 'react';
import {formatBillNumber,formatOrderPayment,money,localDate,type State} from '../domain/model';

export function BillingDashboard({state,admin,navigate}:{state:State;admin:boolean;navigate:(page:string)=>void}){
 /* Keep overview collapsed so product grid + cart stay fully visible (reference POS layout). */
 const [expanded,setExpanded]=useState(false);
 const today=localDate(new Date().toISOString());
 const paid=state.orders.filter(o=>o.state==='paid'&&localDate(o.created)===today);
 const sales=paid.reduce((sum,o)=>sum+o.totals.total,0);
 const countLabel=`${paid.length} ${paid.length===1?'order':'orders'}`;
 return <details className="billing-overview" open={expanded}><summary onClick={event=>{event.preventDefault();setExpanded(value=>!value);}}>Today's overview <span>{admin?`${money(sales)} · ${countLabel}`:countLabel}</span></summary><div className="billing-dashboard">
  <section className="dashboard-panel"><h2>Today's Summary</h2><div className="dashboard-stats" style={!admin?{gridTemplateColumns:'minmax(0,1fr)'}:undefined}>{admin&&<div><span className="stat-symbol green">₹</span><small>Total sales</small><strong>{money(sales)}</strong></div>}<div><ReceiptText className="stat-symbol blue"/><small>Total orders</small><strong>{paid.length}</strong></div>{admin&&<div><ChartNoAxesCombined className="stat-symbol purple"/><small>Avg. order value</small><strong>{money(paid.length?Math.round(sales/paid.length):0)}</strong></div>}</div></section>
  <section className="dashboard-panel"><div className="dashboard-title"><h2>Recent Orders</h2><button onClick={()=>navigate('Orders')}>View all</button></div><table><thead><tr><th>Bill no.</th><th>Time</th><th>Amount</th><th>Payment</th></tr></thead><tbody>{state.orders.slice(0,3).map(o=><tr key={o.id}><td>{formatBillNumber(o.reference)}{o.state==='cancelled'?' · Cancelled':''}</td><td>{new Date(o.created).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</td><td>{money(o.totals.total)}</td><td>{formatOrderPayment(o)}</td></tr>)}</tbody></table>{!state.orders.length&&<p>No saved orders yet.</p>}</section>
 </div></details>;
}
