'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
// Child edits (refinements, canvas AI, editor chat) linked to each request for the admin cost views. QA fixes, 30 Nov
// 2026 (DEF-184 speed): this ran on every Analytics and Costs request and parsed every child job.json each time. A
// child's lineage fields are now kept per file stamp (inode, modified time, size) and read again only when the file
// changes; the rules for attributing a child are unchanged.
const children=new Map();
async function lineage(file){
 const st=await fs.stat(file),stamp=st.ino+':'+st.mtimeMs+':'+st.size,hit=children.get(file);if(hit?.stamp===stamp)return hit.value;
 let value=null;try{const c=JSON.parse(await fs.readFile(file,'utf8'));value={id:c.id,brandId:c.intake?.brandId,refinementParentId:c.refinement?.parentId,canvasPlacementId:c.intake?.canvasAI?.placementId,chat:c.chat?{placementId:c.chat.placementId,brandId:c.chat.brandId,parentId:c.chat.parentId}:null};}catch(e){if(e.code==='ENOENT')throw e;}
 if(children.size>20000)children.clear();children.set(file,{stamp,value});return value;
}
async function link(root,records){for(const r of records){const sources=new Set(r.analytics?.sourceIds||[r._id]),base=path.join(root,'output/creative-ai/jobs',r._id);for(const family of ['refinements','canvas-ai','editor-chat-ai']){let ids;try{ids=await fs.readdir(path.join(base,family));}catch(e){if(e.code==='ENOENT')continue;throw e;}for(const id of ids.filter(id=>/^creative-[a-z0-9-]+$/.test(id))){try{const child=await lineage(path.join(base,family,id,'job.json'));if(!child)continue;if(child.id!==id||child.brandId!==r.brandId)continue;if(family==='refinements'&&child.refinementParentId!==r._id)continue;if(family==='canvas-ai'&&!child.canvasPlacementId)continue;if(family==='editor-chat-ai'&&(!child.chat?.placementId||child.chat.brandId!==r.brandId||child.chat.parentId&&child.chat.parentId!==r._id))continue;sources.add(id);}catch{/* Unreadable or conflicting lineage is not attributed. */}}}r.analytics={...r.analytics,sourceIds:[...sources]};}}
module.exports={link};
