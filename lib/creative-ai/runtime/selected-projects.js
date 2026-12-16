'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');

// Curated examples are read-only. Never create generation jobs or add to usage totals.
module.exports=async function selectedProjects(root,req,res,pathname){
 const match=/^\/creative-ai\/api\/brands\/(brand-[a-z0-9-]+)\/selected-projects(?:\/(\d+-\d+\.(?:jpg|png|webp)))?$/.exec(pathname);
 if(!match||req.method!=='GET')return false;
 const [,brandId,file]=match, dir=path.join(root,'output/creative-ai/brands',brandId,'selected-projects');
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 try{
  const data=JSON.parse(await fs.readFile(path.join(dir,'index.json'),'utf8'));
  if(data.brandId!==brandId)throw Error('Incorrect gallery brand');
  if(!file){
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify(data));return true;
  }
  if(data.projects.some(p=>p.images.some(i=>i.file===file||i.thumb===file))){
   const bytes=await fs.readFile(path.join(dir,file));
   res.writeHead(200,{'Content-Type':'image/'+(file.endsWith('.jpg')?'jpeg':file.split('.').pop())});
   res.end(bytes);return true;
  }
 }catch(error){if(error.code!=='ENOENT')throw error;}
 res.writeHead(404);res.end();return true;
};
