'use strict';
// Account credit state v1 (QA 30 Nov 2026, DEF-359, approved by Neha). Duroflex and Sleepyhead share ONE AI provider account.
// On the hosted Studio (29 Nov) the account ran out of credits: the first project said so, and the next 28 were still
// accepted by Check brief and Create and each failed within a minute with a generic message. When any request is classified
// as "credits exhausted", that is now recorded once for the whole workspace in output/creative-ai/provider-credit-state.json
// (written atomically: a unique temp file, then a rename), with the time and the provider's error code. Readiness refuses to
// start new work while it is active. It expires by itself after 15 minutes, so nobody stays blocked once credits are topped
// up; clear() removes it at once. No provider message, key or prompt is stored.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const FILE='provider-credit-state.json',VERSION=1,ACTIVE_MS=15*60*1000;
const file=root=>{if(typeof root!=='string'||!root)throw Error('Workspace root is required');return path.join(root,'output','creative-ai',FILE);};
const safeCode=c=>typeof c==='string'&&/^[a-z_]{1,60}$/.test(c)?c:'credits_exhausted';
// The active state, or null when there is none, it expired, or it cannot be read.
async function read(root,{now=Date.now()}={}){
 let v;try{v=JSON.parse(await fs.readFile(file(root),'utf8'));}catch{return null;}
 const at=Date.parse(v?.at),until=at+ACTIVE_MS;
 if(v?.version!==VERSION||!Number.isFinite(at)||now>=until||at>now+60000)return null;
 return {version:VERSION,code:safeCode(v.code),at:new Date(at).toISOString(),until:new Date(until).toISOString()};
}
// Records the state once: an active state is kept as it is (its 15 minutes are not extended by later refusals).
async function record(root,{code}={},{now=Date.now()}={}){
 const existing=await read(root,{now});if(existing)return existing;
 const target=file(root),value={version:VERSION,code:safeCode(code),at:new Date(now).toISOString()};
 await fs.mkdir(path.dirname(target),{recursive:true});
 const tmp=target+'.'+crypto.randomUUID()+'.tmp';
 try{await fs.writeFile(tmp,JSON.stringify(value),{flag:'wx'});await fs.rename(tmp,target);}catch(e){await fs.rm(tmp,{force:true}).catch(()=>{});throw e;}
 return read(root,{now});
}
async function clear(root){await fs.rm(file(root),{force:true});}
// Readiness sentence (plain, no provider wording): "… try again after 21:35 IST."
function message(state){
 const time=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Kolkata'}).format(new Date(state.until));
 return 'AI credits have run out. Nothing was charged for this design. Ask an admin to top up the AI account, then try again after '+time+' IST.';
}
module.exports={VERSION,ACTIVE_MS,FILE,read,record,clear,message};
