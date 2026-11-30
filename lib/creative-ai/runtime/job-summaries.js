'use strict';
// Project summaries for the list routes (21 Nov 2026, memory review). The project list (GET /creative-ai/api/jobs,
// asked every few seconds by an open Studio page) and the bulk project route read and decoded EVERY job.json at
// once: 365 files, 134 MB on the local copy (each carries its pinned brand knowledge). The server peaked at about
// 800 MB although only ~34 MB was in use at rest, which is why it ran out of memory on startup and under load.
// Here each project is read through the store's own read (so the workspace and access rules still apply) only when
// its job.json changes, eight at a time, and only the few fields the lists use are kept (~1 KB per project).
// A project that cannot be read is left out and tried again next time; nothing is cached for it.
const fs=require('fs/promises'),path=require('path');
const LIMIT=8,caches=new WeakMap();
async function mapLimit(items,fn,limit){const out=new Array(items.length);let next=0;await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(next<items.length){const i=next++;out[i]=await fn(items[i]);}}));return out;}
function summary(j){
 const by=j.submittedBy;
 return {id:j.id,status:j.status,createdAt:j.createdAt,updatedAt:j.updatedAt,outputs:Array.isArray(j.results)?j.results.length:0,
  intake:{brandId:j.intake?.brandId||null,brandUrl:j.intake?.brandUrl||null,requestKey:j.intake?.requestKey||null},
  ...(by?{submittedBy:{id:by.id,name:by.name,username:by.username}}:{}),
  // The job's own "internal work" reason (client-visibility.reason), worked out once from the full record.
  internalReason:require('./client-visibility').reason(j)||null};
}
// brandId (optional): a project's brand never changes, so projects already known to belong to another brand are not
// even checked; new or unknown projects are read once to learn their brand.
async function summaries(runtime,{brandId=null}={}){
 const store=runtime.store;let cache=caches.get(store);if(!cache){cache=new Map();caches.set(store,cache);}
 let ids;try{ids=(await fs.readdir(store.root)).filter(id=>/^creative-[a-z0-9-]+$/.test(id));}catch(e){if(e.code==='ENOENT')return [];throw e;}
 const present=new Set(ids);for(const id of cache.keys())if(!present.has(id))cache.delete(id);
 const rows=await mapLimit(ids,async id=>{
  if(brandId&&cache.get(id)&&cache.get(id).summary.intake.brandId!==brandId)return null;
  let st;try{st=await fs.stat(path.join(store.dir(id),'job.json'));}catch{cache.delete(id);return null;}
  const stamp=st.mtimeMs+':'+st.size,hit=cache.get(id);if(hit&&hit.stamp===stamp)return hit.summary;
  try{const s=summary(await store.read(id,{hydrate:false}));cache.set(id,{stamp,summary:s});return s;}catch{cache.delete(id);return null;}
 },LIMIT);
 return rows.filter(s=>s&&(!brandId||s.intake.brandId===brandId)).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
}
// Same rule as client-visibility.visible, using the saved reason plus the internal-work register.
async function visible(root,rows){const r=await require('./client-visibility').registry(root);return rows.filter(s=>!(r?.jobs?.[s.id]?.reason||s.internalReason));}

// Saved-file index for the store's own scans (QA fixes, 30 Nov 2026: DEF-098, DEF-156, DEF-161).
// The estimate behind every Check brief, the duplicate-request check at every Create (under the global create lock),
// startup recovery and the periodic reconciliation each parsed every job.json (151 MB on the 404-project copy) and
// held all of them at once (~200 MB per call; the local server ran out of memory 14 times). One empty or truncated
// job.json stopped every Create for every user in both brands (DEF-156).
// Here each project's job.json is read through the store's readSaved (never a viewer's rule, so a member's own request
// still sees teammates' projects: AGENTS.md "Members could not create", 27 Nov 2026) only when its file stamp changes,
// eight at a time, and only a small record is kept: the fields those scans read, without the pinned brand knowledge,
// guides, submitted brief or receipt diagnostics. A file that cannot be read is left out, kept in an admin list
// (unreadable) and logged once per version of the file; it is never deleted or rewritten.
const ID=/^creative-[a-z0-9-]+$/,READS=8,indexes=new Map(),pricings=new Map();
// Storage that is busy or out of handles is not "unreadable": the scan reports it and the duplicate check stops
// rather than risk creating a second project for the same request.
const TRANSIENT=new Set(['EMFILE','ENFILE','EAGAIN','EBUSY','ENOMEM']);
const HEAVY_INTAKE=new Set(['brandKnowledge','customProfiles','productProtection','canvasAssets','jobInputs','websiteCertificationApproval','campaignClarification','approvedLogoReference']);
const KEEP=['id','version','createdAt','updatedAt','status','stage','localExecution','synthetic','error','errorCode','submittedBy','executionBackendVersion','runtimeConfig','results'];
const defined=o=>{for(const k of Object.keys(o))if(o[k]===undefined)delete o[k];return o;};
// Receipts keep what the estimates price (kind, model, usage, the receipt's own pricing and time). Pricing tables are
// shared between records: identical tables are kept once.
function pricing(p){if(!p||typeof p!=='object')return p;const key=JSON.stringify(p);let v=pricings.get(key);if(!v){v=p;pricings.set(key,v);}return v;}
function receipt(r){if(!r||typeof r!=='object')return r;return defined({kind:r.kind,model:r.model,requestId:r.requestId,requestKey:r.requestKey,key:r.key,recordedAt:r.recordedAt,created:r.created,usage:r.usage,pricing:pricing(r.pricing),responseStatus:r.responseStatus,
 componentRepair:r.componentRepair?defined({key:r.componentRepair.key}):undefined,handoff:r.handoff&&typeof r.handoff==='object'&&'directCheck' in r.handoff?{directCheck:r.handoff.directCheck}:undefined});}
const placement=d=>d&&typeof d==='object'?defined({id:d.id,name:d.name,placement:d.placement,formatId:d.formatId,formatName:d.formatName,outputKind:d.outputKind,dimensions:d.dimensions,carousel:d.carousel?defined({id:d.carousel.id}):undefined}):d;
function scanRecord(j){
 const out={};for(const k of KEEP)if(j[k]!==undefined)out[k]=j[k];
 if(j.intake&&typeof j.intake==='object'){out.intake={};for(const [k,v] of Object.entries(j.intake))if(!HEAVY_INTAKE.has(k))out.intake[k]=v;}
 if(Array.isArray(j.selection))out.selection=j.selection.map(s=>s&&typeof s==='object'?defined({id:s.id,description:placement(s.description)}):s);
 if(Array.isArray(j.placements))out.placements=j.placements.map(placement);
 const b=j.budget;if(b&&typeof b==='object')out.budget=defined({reasoningCalls:b.reasoningCalls,imageCalls:b.imageCalls,maxReasoningCalls:b.maxReasoningCalls,maxImageCalls:b.maxImageCalls,deadline:b.deadline,requestStates:b.requestStates,receipts:Array.isArray(b.receipts)?b.receipts.map(receipt):b.receipts});
 return out;
}
function why(e,size){return size===0?'its saved file is empty':e instanceof SyntaxError?'its saved file is damaged or incomplete':'its saved file could not be opened';}
async function scanIndex(store){
 const root=path.resolve(store.root);let idx=indexes.get(root);if(!idx){idx={entries:new Map(),reading:new Map()};indexes.set(root,idx);}
 let ids;try{ids=(await fs.readdir(store.root)).filter(id=>ID.test(id));}catch(e){if(e.code==='ENOENT')return {records:[],unreadable:[],failed:[]};throw e;}
 const present=new Set(ids);for(const id of idx.entries.keys())if(!present.has(id))idx.entries.delete(id);
 const failed=[];
 // No refresh is shared between callers: a scan started before a project was saved must not answer for a later one.
 // Reads of the same file version are shared.
 const rows=await mapLimit(ids,async id=>{
  let file;try{file=path.join(store.dir(id),'job.json');}catch{return null;}
  let st;try{st=await fs.stat(file);}catch(e){if(['ENOENT','ENOTDIR'].includes(e.code)){idx.entries.delete(id);return null;}failed.push({id,error:e});return null;}
  const stamp=st.ino+':'+st.mtimeMs+':'+st.size,hit=idx.entries.get(id);if(hit&&hit.stamp===stamp)return hit;
  const key=id+'|'+stamp;let pending=idx.reading.get(key);
  if(!pending){pending=(async()=>{
   try{const job=await store.readSaved(id,{hydrate:false});if(!job||typeof job!=='object'||Array.isArray(job))throw SyntaxError('Not a saved project');return {stamp,record:scanRecord(job)};}
   catch(e){if(e.code==='ENOENT')return null;if(TRANSIENT.has(e.code))throw e;
    const entry={stamp,unreadable:{id,reason:'Project '+id+' could not be read: '+why(e,st.size)+'. It is left out of project lists, estimates and the duplicate-request check until it is repaired; the file was not changed.',size:st.size,modifiedAt:new Date(st.mtimeMs).toISOString()}};
    console.error('Studio: saved project '+id+' could not be read ('+why(e,st.size)+', '+st.size+' bytes). It is left out of project lists, estimates and the duplicate-request check until it is repaired; the file was not changed.');
    return entry;}
  })().finally(()=>idx.reading.delete(key));idx.reading.set(key,pending);}
  let entry;try{entry=await pending;}catch(e){failed.push({id,error:e});return null;}
  if(!entry){idx.entries.delete(id);return null;}
  if(idx.entries.get(id)?.stamp!==stamp)idx.entries.set(id,entry);return entry;
 },READS);
 return {records:rows.filter(e=>e?.record).map(e=>e.record),unreadable:rows.filter(e=>e?.unreadable).map(e=>e.unreadable),failed};
}
// Projects whose job.json could not be read at the last scan (admins: System health, Request history).
async function unreadable(store){return (await scanIndex(store)).unreadable;}
module.exports={summaries,visible,summary,LIMIT,scanIndex,scanRecord,unreadable};
