import {useCallback,useEffect,useState} from 'react';
import {KeyRound,Search,ShieldCheck,UserCheck,UserX} from 'lucide-react';
import type {Role,Session,StaffUser,State} from '../domain/model';
import type {Result,Services} from '../contracts/services';
import {ResponsiveSelect} from './ResponsiveSelect';

type Props={
 api:Services;
 session:Session;
 unwrap:<T>(promise:Promise<Result<T>>)=>Promise<T>;
 act:(fn:()=>Promise<unknown>,message?:string)=>Promise<void>;
};

export function StaffAccountsCard({api,session,unwrap,act}:Props){
 const [users,setUsers]=useState<StaffUser[]>([]);
 const [loading,setLoading]=useState(false);
 const [role,setRole]=useState<Role>('cashier');
 const [resetTarget,setResetTarget]=useState<string|null>(null);
 const [resetPassword,setResetPassword]=useState('');
 const [currentPass,setCurrentPass]=useState('');
 const [newPass,setNewPass]=useState('');

 const loadUsers=useCallback(async()=>{
  if(!api.listUsers)return;
  setLoading(true);
  try{
   setUsers(await unwrap(api.listUsers()));
  }catch{/* Ignore when mocked without listUsers */}
  finally{setLoading(false);}
 },[api,unwrap]);

 useEffect(()=>{void loadUsers();},[loadUsers]);

 return (
  <section className="settings-card staff-card">
   <div className="settings-card-head">
    <h2>Staff &amp; access</h2>
    {api.listUsers&&<button type="button" disabled={loading} onClick={()=>void loadUsers()}>{loading?'…':'Refresh'}</button>}
   </div>
   <p className="settings-note">Signed in as <b>{session.username}</b> · Admin</p>

   {users.length>0&&(
    <div className="staff-list" role="region" aria-label="Staff directory">
     {users.map(u=>(
      <div className={`staff-row${u.active?'':' is-disabled'}`} key={u.username}>
       <div className="staff-info">
        <b>{u.username}</b>
        <span className={`badge ${u.role==='admin'?'good':''}`}>{u.role}</span>
        {!u.active&&<span className="badge bad">Disabled</span>}
       </div>
       <div className="staff-actions">
        {api.resetUserPassword&&(
         <button type="button" onClick={()=>{setResetTarget(resetTarget===u.username?null:u.username);setResetPassword('');}}>
          <KeyRound size={15}/>Reset PW
         </button>
        )}
        {api.setUserActive&&(
         <button
          type="button"
          className={u.active?'danger':undefined}
          disabled={u.username===session.username&&u.active}
          title={u.username===session.username?'Cannot disable active self':undefined}
          onClick={()=>void act(async()=>{
           await unwrap(api.setUserActive!(u.username,!u.active));
           await loadUsers();
          },u.active?`${u.username} disabled`:`${u.username} enabled`)}
         >
          {u.active?<><UserX size={15}/>Disable</>:<><UserCheck size={15}/>Enable</>}
         </button>
        )}
       </div>
       {resetTarget===u.username&&api.resetUserPassword&&(
        <form
         className="staff-reset-form"
         onSubmit={e=>{
          e.preventDefault();
          void act(async()=>{
           await unwrap(api.resetUserPassword!(u.username,resetPassword));
           setResetTarget(null);
           setResetPassword('');
          },`Password updated for ${u.username}`);
         }}
        >
         <input type="password" required minLength={12} maxLength={128} placeholder="New password (min 12 chars)" value={resetPassword} onChange={e=>setResetPassword(e.target.value)}/>
         <button type="submit" className="primary">Save</button>
         <button type="button" onClick={()=>{setResetTarget(null);setResetPassword('');}}>Cancel</button>
        </form>
       )}
      </div>
     ))}
    </div>
   )}

   <form
    className="settings-cashier"
    onSubmit={e=>{
     e.preventDefault();
     const form=e.currentTarget;
     const f=new FormData(form);
     const username=String(f.get('username')).trim();
     const password=String(f.get('password'));
     void act(async()=>{
      await unwrap(api.addUser(username,password,role));
      form.reset();
      setRole('cashier');
      await loadUsers();
     },`${role==='admin'?'Admin':'Cashier'} account created`);
    }}
   >
    <label>Username<input name="username" required minLength={3} maxLength={40} pattern="[A-Za-z0-9_.\-]{3,40}" title="3–40 characters: letters, numbers, . _ -" autoComplete="off" placeholder="e.g. cashier1"/></label>
    <label>Password<input name="password" type="password" required minLength={12} maxLength={128} title="At least 12 characters" autoComplete="new-password" placeholder="Min. 12 characters"/></label>
    <label>Role<ResponsiveSelect value={role} onChange={v=>setRole(v as Role)} options={[{value:'cashier',label:'Cashier'},{value:'admin',label:'Administrator'}]}/></label>
    <button type="submit">Add staff account</button>
   </form>
   <p className="settings-note">Username: 3–40 letters/numbers · Password: at least 12 characters</p>

   {api.changePassword&&(
    <details className="staff-change-pw">
     <summary>Change my password</summary>
     <form
      className="settings-cashier"
      onSubmit={e=>{
       e.preventDefault();
       void act(async()=>{
        await unwrap(api.changePassword!(currentPass,newPass));
        setCurrentPass('');
        setNewPass('');
       },'Your password was updated');
      }}
     >
      <label>Current password<input type="password" required value={currentPass} onChange={e=>setCurrentPass(e.target.value)} autoComplete="current-password"/></label>
      <label>New password<input type="password" required minLength={12} maxLength={128} value={newPass} onChange={e=>setNewPass(e.target.value)} autoComplete="new-password" placeholder="Min. 12 characters"/></label>
      <button type="submit">Update my password</button>
     </form>
    </details>
   )}
  </section>
 );
}

export function AuditLogCard({audit}:{audit:State['audit']}){
 const [query,setQuery]=useState('');
 const [limit,setLimit]=useState(25);
 const rows=[...audit].reverse().filter(entry=>{
  const text=query.trim().toLowerCase();
  if(!text)return true;
  return entry.actor.toLowerCase().includes(text)||entry.action.toLowerCase().includes(text)||entry.record.toLowerCase().includes(text)||entry.reason.toLowerCase().includes(text);
 });
 const shown=rows.slice(0,limit);

 return (
  <section className="settings-card audit-card">
   <div className="settings-card-head">
    <h2><ShieldCheck size={18}/> Audit trail</h2>
    <span className="settings-note">{rows.length} {rows.length===1?'event':'events'}</span>
   </div>
   <div className="audit-search">
    <Search size={16}/>
    <input aria-label="Filter audit events" placeholder="Filter by staff, action, or reason…" value={query} onChange={e=>setQuery(e.target.value)}/>
   </div>
   {shown.length?(
    <div className="audit-table-wrap">
     <table className="audit-table">
      <thead><tr><th scope="col">Time</th><th scope="col">Staff</th><th scope="col">Action</th><th scope="col">Details</th></tr></thead>
      <tbody>
       {shown.map((entry,idx)=>(
        <tr key={`${entry.at}-${idx}`}>
         <td className="audit-when">{new Date(entry.at).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})}</td>
         <td><b>{entry.actor}</b></td>
         <td><span className="badge">{entry.action}</span></td>
         <td className="audit-detail">{entry.reason||entry.record}</td>
        </tr>
       ))}
      </tbody>
     </table>
    </div>
   ):<p className="settings-note">No matching audit events recorded yet.</p>}
   {rows.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+50)}>Show more ({rows.length-limit} remaining)</button>}
  </section>
 );
}
