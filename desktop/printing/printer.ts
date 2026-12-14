import {BrowserWindow} from 'electron';
import {servedContents,type Job,type Order} from '../../src/domain/model';
import {receiptHtml} from '../../src/domain/receipt';

function estimateOrderHeightMicrons(order:Order){
 const detailLines=order.lines.reduce((sum,line)=>{
  const served=servedContents(line);
  return sum+1+served.contents.length+(served.note?1:0);
 },0);
 return Math.max(90000,(detailLines*12+90)*1000);
}

async function measureHeightMicrons(win:BrowserWindow,fallbackMicrons:number){
 const floor=Math.max(90000,fallbackMicrons);
 try{
  if(!win.webContents.getURL().startsWith('data:text/html'))return floor;
  const px=await Promise.race([
   win.webContents.executeJavaScript('Math.max(document.body?.scrollHeight||0,document.documentElement?.scrollHeight||0)',true),
   new Promise<number>(resolve=>setTimeout(()=>resolve(0),500))
  ]);
  if(Number.isFinite(px)&&px>40)return Math.max(floor,Math.ceil(px*265)+20000);
 }catch{/* keep estimated height */}
 return floor;
}

let warmPrintWindow:BrowserWindow|null=null;
let warmPrintWindowBusy=false;

function createHiddenPrintWindow(){
 return new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
}

export function closePrintWindow(){
 if(warmPrintWindow&&!warmPrintWindow.isDestroyed())warmPrintWindow.destroy();
 warmPrintWindow=null;
 warmPrintWindowBusy=false;
}

async function withPrintWindow<T>(fn:(win:BrowserWindow)=>Promise<T>):Promise<T>{
 const useWarm=!warmPrintWindowBusy;
 if(useWarm){
  warmPrintWindowBusy=true;
  try{
   if(!warmPrintWindow||warmPrintWindow.isDestroyed())warmPrintWindow=createHiddenPrintWindow();
   return await fn(warmPrintWindow);
  }finally{warmPrintWindowBusy=false;}
 }
 const temp=createHiddenPrintWindow();
 try{return await fn(temp);}
 finally{if(!temp.isDestroyed())temp.destroy();}
}

async function printSilentHtml(html:string,printer:string,widthMm:string,heightMicrons:number):Promise<{state:'submitted'|'failed'|'unknown';detail:string}>{
 return withPrintWindow(async win=>{
  try{
   const [printers]=await Promise.all([win.webContents.getPrintersAsync(),win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))]);
   if(!printers.some(p=>p.name===printer))return {state:'failed',detail:'Assigned printer is not installed'};
   const pageHeight=await measureHeightMicrons(win,heightMicrons);
   return await new Promise(resolve=>{
    let done=false;
    const finish=(state:'submitted'|'failed'|'unknown',detail:string)=>{if(done)return;done=true;clearTimeout(timer);resolve({state,detail});};
    const timer=setTimeout(()=>finish('unknown','No print-system response. Check physical output before reprinting.'),30000);
    try{
     win.webContents.print({silent:true,deviceName:printer,printBackground:false,margins:{marginType:'none'},pageSize:{width:Number(widthMm)*1000,height:pageHeight}},(success,reason)=>finish(success?'submitted':'unknown',success?'Print system accepted the document; physical output unverified':reason||'Print-system failure; output may be ambiguous'));
    }catch(e){finish('failed',e instanceof Error?e.message:'Dispatch rejected');}
   });
  }catch(e){return {state:'failed',detail:e instanceof Error?e.message:'Printer unavailable'};}
 });
}

/** Silent thermal print for arbitrary HTML (expense bill, etc.). Does not change order receipt jobs. */
export async function printThermalHtml(html:string,printer:string,widthMm:string,heightMicrons:number):Promise<{state:'submitted'|'failed'|'unknown';detail:string}>{
 if(!printer)return {state:'failed',detail:'No printer assigned. Configure the bill printer in Settings before printing expenses.'};
 return printSilentHtml(html,printer,widthMm,heightMicrons);
}

export async function dispatch(order:Order,job:Job):Promise<{state:'submitted'|'failed'|'unknown';detail:string}>{
 if(!job.printer)return {state:'failed',detail:'No printer assigned. Configure Settings before retrying.'};
 return printSilentHtml(receiptHtml(order,job.kind,job.copy),job.printer,order.settings.width,estimateOrderHeightMicrons(order));
}
