import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';

export type SupabaseSyncConfig={url:string;serviceKey:string;shopId:string};

function parseEnvFile(path:string){
 if(!existsSync(path))return;
 for(const line of readFileSync(path,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)){
  const trimmed=line.trim();
  if(!trimmed||trimmed.startsWith('#'))continue;
  const eq=trimmed.indexOf('=');
  if(eq<=0)continue;
  const key=trimmed.slice(0,eq).trim();
  let value=trimmed.slice(eq+1).trim();
  if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);
  if(!(key in process.env)||process.env[key]==='')process.env[key]=value;
 }
}

/** Loads optional .env files. Missing config keeps POS fully local. */
export function loadSyncEnv(paths:string[]){for(const path of paths)parseEnvFile(path);}

export function readSupabaseSyncConfig(userData?:string):SupabaseSyncConfig|null{
 if(userData){
  const file=join(userData,'supabase.json');
  if(existsSync(file)){
   try{
    const raw=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')) as {url?:string;serviceKey?:string;shopId?:string};
    if(raw.url&&raw.serviceKey)return {url:raw.url.replace(/\/$/,''),serviceKey:raw.serviceKey,shopId:raw.shopId?.trim()||'default'};
   }catch{/* ignore invalid optional config */}
  }
 }
 const url=(process.env.POS_SUPABASE_URL||process.env.SUPABASE_URL||'').trim().replace(/\/$/,'');
 const serviceKey=(process.env.POS_SUPABASE_SERVICE_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
 const shopId=(process.env.POS_SUPABASE_SHOP_ID||'default').trim()||'default';
 if(!url||!serviceKey)return null;
 return {url,serviceKey,shopId};
}

export function writeSupabaseSyncConfig(userData:string,config:SupabaseSyncConfig):SupabaseSyncConfig{
 const clean:SupabaseSyncConfig={
  url:config.url.trim().replace(/\/$/,''),
  serviceKey:config.serviceKey.trim(),
  shopId:(config.shopId||'default').trim()||'default'
 };
 if(!/^https:\/\/\S+/.test(clean.url))throw Error('Enter a valid https:// Supabase project URL.');
 if(clean.serviceKey.length<20)throw Error('Enter a valid Supabase service role key.');
 const target=join(userData,'supabase.json');
 mkdirSync(dirname(target),{recursive:true});
 writeFileSync(target,JSON.stringify({url:clean.url,serviceKey:clean.serviceKey,shopId:clean.shopId},null,2),'utf8');
 return clean;
}
