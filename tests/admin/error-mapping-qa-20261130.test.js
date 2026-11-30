'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-004 / DEF-015 / DEF-012.
// Before: every Studio error became 400 "CA-101" (403, 404 and 413 too), an internal exception's own text reached the
// page ("Cannot read properties of undefined (reading 'map')"), about 80 not-found answers showed the server's absolute
// file path ("ENOENT: no such file or directory, open '/…/output/creative-ai/…'"), and a change sent with
// "Origin: null" got 500 on the console and 400 "Invalid URL" on the Studio instead of 403.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {start,BRANDS}=require('./helpers/qa-20261130-server.cjs');
let s;
const leaks=(text,root)=>[root,os.tmpdir(),'ENOENT','no such file','/output/','Cannot read propert','TypeError'].filter(x=>text.includes(x));
before(async()=>{s=await start();for(const [id,brandId,owner,extra] of [['creative-qa-b-alice',BRANDS.duroflex,s.users.alice,{}],['creative-qa-b-alice-sh',BRANDS.sleepyhead,s.users.alice,{}],['creative-qa-b-incomplete',BRANDS.duroflex,s.users.alice,{incomplete:true}]]){
 const job=extra.incomplete?{id,intake:{brandId},submittedBy:owner,createdAt:'2026-11-30T00:00:00Z',status:'finished'}:{id,intake:{brandId},submittedBy:owner,createdAt:'2026-11-30T00:00:00Z',status:'finished',results:[]};
 await s.app.runtime.store.save(id,'job.json',job);}});
after(()=>s?.close());

test('DEF-004: an unexpected server error answers 500 with a plain sentence, a code and a reference, never its own text',async()=>{
 const r=await s.request('/creative-ai/api/jobs/creative-qa-b-incomplete'),body=await r.json();
 assert.equal(r.status,500,JSON.stringify(body));assert.equal(body.clientCode,'CA-900');assert.match(body.reference,/^CAI-[A-F0-9]{12}$/);
 assert.deepEqual(leaks(body.error,s.root),[],body.error);assert.match(body.error,/did not finish/);
 // The internal reason stays on the server, under the reference the page shows.
 const incident=JSON.parse(await fs.readFile(path.join(s.root,'output/creative-ai/incidents',body.reference+'.json'),'utf8'));assert.equal(incident.httpStatus,500);assert.ok(incident.reason.length>0);
});

test('DEF-004: real 403, 404 and 413 statuses are kept, each with its own code',async()=>{
 // 413: a body over the route's limit (selected-version accepts 5,000 bytes).
 const big=await s.request('/creative-ai/api/jobs/creative-qa-b-alice/selected-version',{method:'POST',body:{note:'x'.repeat(6000)}}),bigBody=await big.json();
 assert.equal(big.status,413,JSON.stringify(bigBody));assert.equal(bigBody.clientCode,'CA-413');assert.match(bigBody.error,/too large/i);
 // A failure that carries its own status inside the Studio handler (here 403 and 404) keeps it.
 const {createHandler}=require('../../lib/creative-ai/runtime/http'),root=await fs.mkdtemp(path.join(os.tmpdir(),'qa-b-status-'));
 try{const app=createHandler({root,dossierStore:{},provider:{}});await app.runtime.publishing.ready;
  for(const [status,message] of [[403,'This brand belongs to another workspace.'],[404,'Request not found.'],[409,'This action conflicts with a saved change.'],[401,'Upstream service refused the key.']]){
   app.runtime.brands.list=async()=>{throw Object.assign(Error(message),{status});};let code,payload;
   await app.handle({method:'GET',url:'/creative-ai/api/brands'},{writeHead(c){code=c;},end(b){payload=JSON.parse(b);}},'/creative-ai/api/brands');
   if(status===401){assert.equal(code,500,'a 401 from inside the Studio is not the browser\'s sign-in');assert.doesNotMatch(payload.error,/key/);}
   else{assert.equal(code,status,message);assert.equal(payload.error,message);assert.equal(payload.clientCode,'CA-'+status);}
  }
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('DEF-015: not-found answers never show server file paths (Studio and console)',async()=>{
 const studio=[['DELETE','/creative-ai/api/jobs/creative-qa-b-alice/editable/continuity/hero/shares/00000000-0000-4000-8000-000000000000'],['GET','/creative-ai/api/jobs/creative-qa-b-alice/editable/continuity/hero'],['GET','/creative-ai/api/jobs/creative-qa-b-alice-sh/files/static-missing.png'],['GET','/creative-ai/api/jobs/creative-qa-b-missing']];
 for(const [method,p] of studio){const r=await s.request(p,{method}),text=await r.text();assert.equal(r.status,404,p+' '+text);assert.deepEqual(leaks(text,s.root),[],p+' '+text);assert.equal(JSON.parse(text).clientCode,'CA-404');}
 for(const p of ['/admin/api/requests/creative-qa-b-missing','/admin/api/tracking/jobs/creative-qa-b-missing/assets','/admin/api/requests/creative-qa-b-missing/journey']){const r=await s.request(p,{as:'admin'}),text=await r.text();assert.equal(r.status,404,p+' '+text);assert.deepEqual(leaks(text,s.root),[],p+' '+text);}
});

test('DEF-012: a change sent with Origin "null" (or an unreadable origin) is refused with 403 in Studio and console',async()=>{
 for(const origin of ['null','not a url']){
  const studio=await s.request('/creative-ai/api/studio/preflight',{method:'POST',origin,body:{}}),consoleAnswer=await s.request('/admin/api/logout',{method:'POST',origin,body:{}});
  assert.equal(studio.status,403,origin+' '+await studio.text());assert.equal(consoleAnswer.status,403,origin+' '+await consoleAnswer.text());
 }
 assert.equal((await s.request('/admin/api/session',{as:'alice'})).status,200,'the session survived the refused sign-out');
});

test('sentences written for people still reach the page with 400; malformed bodies are 400, not 500',async()=>{
 const r=await s.request('/creative-ai/api/studio/generate',{method:'POST',body:{draft:{},token:'x'}}),body=await r.json();assert.equal(r.status,400);assert.equal(body.error,'Run the readiness check first.');assert.equal(body.clientCode,'CA-101');
 for(const raw of ['{"a":','[1]','{"a":1,"a":2}']){const bad=await s.request('/creative-ai/api/studio/generate',{method:'POST',raw}),text=await bad.text();assert.equal(bad.status,400,raw+' '+text);assert.deepEqual(leaks(text,s.root),[],text);}
 const invalid=await s.request('/creative-ai/api/studio/generate',{method:'POST',raw:Buffer.from([0x7b,0x22,0xff,0x22,0x3a,0x31,0x7d])}),invalidText=await invalid.text();assert.equal(invalid.status,400,invalidText);assert.doesNotMatch(invalidText,/TypeError|encoding utf-8/);assert.match(JSON.parse(invalidText).error,/not valid UTF-8/);
});
