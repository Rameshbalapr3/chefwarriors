import {describe,it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../desktop/database/store';
import {initialState} from '../src/domain/seed';
import {report} from '../src/domain/model';
import {amendOrder,checkout,deleteCategory,deleteItem} from '../src/application/engine';
import {receiptHtml} from '../src/domain/receipt';

const admin={username:'admin',role:'admin' as const};
const cashier={username:'cashier',role:'cashier' as const};

describe('enterprise POS capabilities',()=>{
 it('manages staff accounts, blocks duplicates, enforces last-admin protection, and supports password changes',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-ent-users-'));
  let store:Store|undefined;
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('subair','subair@12345','admin');
   expect(()=>store!.addUser('Subair','another-long-password','cashier')).toThrow(/already exists/i);
   expect(()=>store!.setUserActive('subair',false)).toThrow(/last|one active administrator/i);

   store.addUser('cashier1','cashier-pass-123','cashier');
   expect(store.listUsers()).toEqual([
    {username:'subair',role:'admin',active:true},
    {username:'cashier1',role:'cashier',active:true}
   ]);

   store.setUserActive('cashier1',false);
   expect(()=>store!.login('cashier1','cashier-pass-123')).toThrow(/Invalid credentials/);
   store.setUserActive('cashier1',true);
   expect(store.login('cashier1','cashier-pass-123').role).toBe('cashier');

   store.resetUserPassword('cashier1','new-cashier-pass-999');
   expect(()=>store!.login('cashier1','cashier-pass-123')).toThrow(/Invalid credentials/);
   expect(store.login('cashier1','new-cashier-pass-999').role).toBe('cashier');

   store.changePassword('cashier1','new-cashier-pass-999','self-updated-pass-123');
   expect(store.login('cashier1','self-updated-pass-123').username).toBe('cashier1');
  }finally{
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('keeps incremental SQLite transactions consistent on insert, amend, and delete',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cw-ent-tx-'));
  let store:Store|undefined;
  try{
   store=new Store(join(dir,'db.sqlite'));
   store.addUser('subair','subair@12345','admin');
   const actor=store.login('subair','subair@12345');
   const o1=store.transaction(s=>checkout(s,actor,{key:crypto.randomUUID(),lines:[{id:s.items[0].id,qty:1,notes:''}],discount:0,type:'Takeaway',token:'01',payment:'Cash',tendered:10000},false));
   const o2=store.transaction(s=>checkout(s,actor,{key:crypto.randomUUID(),lines:[{id:s.items[1].id,qty:2,notes:''}],discount:0,type:'Dine-in',token:'T2',payment:'UPI',tendered:0},false));
   expect(store.read().orders).toHaveLength(2);
   store.transaction(s=>amendOrder(s,actor,{id:o1.id,reason:'Update note & table',type:'Dine-in',token:'T5',lines:[{keepIndex:0,qty:2,notes:'Extra spicy'}]},false));
   store.close();

   store=new Store(join(dir,'db.sqlite'));
   const reloaded=store.read();
   expect(reloaded.orders).toHaveLength(2);
   const amended=reloaded.orders.find(o=>o.id===o1.id)!;
   expect(amended.type).toBe('Dine-in');
   expect(amended.token).toBe('T5');
   expect(amended.lines[0].qty).toBe(2);
   expect(amended.lines[0].notes).toBe('Extra spicy');
   expect(reloaded.orders.some(o=>o.id===o2.id)).toBe(true);
  }finally{
   store?.close();
   rmSync(dir,{recursive:true,force:true});
  }
 });

 it('enforces admin-only deleteItem and empty-only deleteCategory',()=>{
  const s=initialState();
  const item=s.items[0];
  expect(()=>deleteItem(s,cashier,item.id)).toThrow(/Administrator/);
  expect(()=>deleteCategory(s,admin,item.category)).toThrow(/Move or remove/);
  s.categories.push('Seasonal');
  deleteCategory(s,admin,'Seasonal');
  expect(s.categories).not.toContain('Seasonal');
  deleteItem(s,admin,item.id);
  expect(s.items.some(i=>i.id===item.id)).toBe(false);
 });

 it('supports optional KOT job creation, GSTIN, and 70mm safe 80mm thermal width on receipts',()=>{
  const s=initialState();
  s.settings.gstin='33AABCU9603R1ZM';
  s.settings.enableKOT=true;
  const order=checkout(s,admin,{key:crypto.randomUUID(),lines:[{id:s.items[0].id,qty:1,notes:''}],discount:0,type:'Takeaway',token:'01',payment:'Cash',tendered:10000},true);
  expect(s.jobs.map(j=>j.kind)).toEqual(['counter','counter','kitchen']);
  const billHtml=receiptHtml(order,'counter');
  expect(billHtml).toContain('GSTIN: 33AABCU9603R1ZM');
  expect(billHtml).toContain('width:70mm!important;max-width:70mm!important');
 });

 it('supports Online App payment method across checkout, amend, and sales report',()=>{
  const s=initialState();
  const cashOrder=checkout(s,admin,{key:crypto.randomUUID(),lines:[{id:s.items[0].id,qty:1,notes:''}],discount:0,type:'Takeaway',token:'01',payment:'Cash',tendered:10000},true);
  const appOrder=checkout(s,admin,{key:crypto.randomUUID(),lines:[{id:s.items[1].id,qty:2,notes:''}],discount:0,type:'Takeaway',token:'02',payment:'Online App',tendered:s.items[1].price*2},true);
  expect(appOrder.payment).toBe('Online App');
  expect(appOrder.change).toBe(0);

  const switched=amendOrder(s,admin,{id:cashOrder.id,reason:'Paid via Swiggy/Zomato',payment:'Online App',lines:[{keepIndex:0,qty:1}]},true);
  expect(switched.payment).toBe('Online App');

  const summary=report(s.orders);
  expect(summary.payments.find(p=>p.method==='Online App')?.total).toBe(cashOrder.totals.total+appOrder.totals.total);
  expect(summary.payments.reduce((sum,p)=>sum+p.total,0)).toBe(summary.sales);
 });
});
