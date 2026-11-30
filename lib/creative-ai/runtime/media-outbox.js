'use strict';
// Save locally and persist an outbox entry before returning. At most two uploads
// run outside application locks. Required remote references still await publish().
const fs=require('fs/promises'),path=require('path'),crypto=require('crypto'),cdn=require('./cdn-media');
const pending=new Map(),running=new Map();let pumping=false;
async function marker(file,value){const temp=file+'.'+crypto.randomUUID()+'.pending';await fs.writeFile(temp,JSON.stringify(value));await fs.rename(temp,file);}
async function enqueue(file){const scope=cdn.scope(file);if(!scope||!(await cdn.config(scope.root))?.enabled)return;
 const token=crypto.randomUUID();await marker(file+'.cdn-pending.json',{version:1,status:'pending',token,file:path.relative(scope.root,file),recordedAt:new Date().toISOString()});pending.set(file,token);pump();
}
function pump(){if(pumping)return;pumping=true;setImmediate(()=>{pumping=false;for(const [file,token]of pending){if(running.size>=2)break;if(running.has(file))continue;pending.delete(file);const work=(async()=>{try{
 // Local files are retained: background work must never evict a newer save.
 await cdn.publish(file,{clearPending:false});
 const latest=JSON.parse(await fs.readFile(file+'.cdn-pending.json','utf8'));
 if(latest.token===token)await fs.rm(file+'.cdn-pending.json',{force:true});
 }catch(e){if(e.code==='CDN_SOURCE_CHANGED'){await enqueue(file);}
 // On network failure the durable marker survives. Maintenance retries later.
 }finally{running.delete(file);if(pending.size)pump();}})();running.set(file,work);}});}
async function drain(){while(pumping||pending.size||running.size){await new Promise(r=>setImmediate(r));await Promise.allSettled([...running.values()]);}}
// Folder listings for the minute-by-minute maintenance walks (QA fixes, 30 Nov 2026, DEF-098). Every minute the outbox
// scan listed all of output/creative-ai (2,578 folders, 76,000 files on the local copy; ~140 ms) and the background
// sweep listed it again. A folder's listing is now kept and reused while the folder's own stamp (inode and modified
// time, which change when an entry is added, removed or renamed in it) is unchanged, and every listing is taken again
// after LISTING_TTL_MS in case a file system does not update folder times. Only sub-folder names and outbox marker
// names are kept, not every file name.
const LISTING_TTL_MS=5*60000,LISTING_MAX=50000;
function listingCache({ttlMs=LISTING_TTL_MS}={}){const entries=new Map();
 return {entries,async get(dir){let st;try{st=await fs.stat(dir);}catch(e){if(['ENOENT','ENOTDIR'].includes(e.code)){entries.delete(dir);return null;}throw e;}if(!st.isDirectory()){entries.delete(dir);return null;}
  const stamp=st.ino+':'+st.mtimeMs,hit=entries.get(dir);if(hit&&hit.stamp===stamp&&Date.now()-hit.at<ttlMs)return hit;
  let list;try{list=await fs.readdir(dir,{withFileTypes:true});}catch(e){if(['ENOENT','ENOTDIR'].includes(e.code)){entries.delete(dir);return null;}throw e;}
  const value={stamp,at:Date.now(),dirs:list.filter(e=>e.isDirectory()).map(e=>e.name),markers:list.filter(e=>!e.isDirectory()&&e.name.endsWith('.cdn-pending.json')).map(e=>e.name)};
  if(entries.size>=LISTING_MAX)entries.clear();entries.set(dir,value);return value;}};
}
const listings=listingCache();
async function resume(root){let found=0;async function walk(dir){const list=await listings.get(dir);if(!list)return;for(const name of list.markers){const file=path.join(dir,name),media=file.slice(0,-17);if(!cdn.scope(media)||running.has(media)||pending.has(media))continue;try{await fs.access(media);const value=JSON.parse(await fs.readFile(file,'utf8'));pending.set(media,value.token);found++;}catch(e){if(e.code!=='ENOENT')throw e;}}for(const name of list.dirs)if(!name.startsWith('.'))await walk(path.join(dir,name));}await walk(path.join(root,'output/creative-ai'));if(found)pump();return found;}
module.exports={enqueue,drain,resume,listingCache};
