'use strict';
// QA fixes 30 Nov 2026 (group B): one isolated signed-in Studio (temporary workspace, in-memory MongoDB, no provider).
// Paid calls throw. Used by the *-qa-20261130 tests in this folder.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {MongoMemoryReplSet}=require('mongodb-memory-server'),{MongoClient}=require('mongodb');
const {createAdminServer}=require('../../../admin-server');
const repo=path.resolve(__dirname,'../../..');
const PASSWORD='fixture-password-123';
const BRANDS={duroflex:'brand-1923d633-e03e-44cc-84b2-bbfb5c152710',sleepyhead:'brand-3a5870df-d114-43eb-ba02-e5d8c3c729de'};
const forbidden=()=>{throw Error('Paid calls forbidden in this test');};
async function start({studio=true,copy=[]}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qa-b-20261130-'));
 await fs.copyFile(path.join(repo,'workspace.json'),path.join(root,'workspace.json'));
 await fs.cp(path.join(repo,'public'),path.join(root,'public'),{recursive:true});
 for(const item of copy)await fs.cp(path.join(repo,item),path.join(root,item),{recursive:true});
 const repl=await MongoMemoryReplSet.create({replSet:{count:1},instanceOpts:[{launchTimeout:60000}]}),client=await new MongoClient(repl.getUri()).connect();
 const app=await createAdminServer({client,db:client.db('qa'),sourceRoot:root,setupToken:'test-only',studio,preview:!studio,provider:{reason:forbidden,generate:forbidden}});
 if(studio)await app.runtime.publishing.ready;
 const users={};users.admin=await app.accounts.create({username:'admin',name:'Admin',password:PASSWORD},null,{bootstrap:true});
 users.alice=await app.accounts.create({username:'alice',name:'Alice',password:PASSWORD},users.admin);users.bob=await app.accounts.create({username:'bob',name:'Bob',password:PASSWORD},users.admin);
 await app.accounts.users.updateMany({role:'member'},{$set:{mustChangePassword:false}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port,cookies={};
 for(const name of ['admin','alice','bob']){const r=await fetch(base+'/admin/api/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username:name,password:PASSWORD})});cookies[name]=r.headers.get('set-cookie').split(';')[0];}
 // as: account name or null (signed out); origin: undefined omits the header.
 const request=(p,{as='alice',method='GET',body,raw,origin=base,headers={}}={})=>fetch(base+p,{method,redirect:'manual',headers:{'Content-Type':'application/json',...(origin===undefined?{}:{Origin:origin}),...(as?{Cookie:cookies[as],'X-Creative-Account':users[as].id}:{}),...headers},body:raw!==undefined?raw:body===undefined?undefined:JSON.stringify(body)});
 const close=async()=>{await new Promise(r=>app.server.close(r));await client.close();await repl.stop();await fs.rm(root,{recursive:true,force:true});};
 return {app,root,base,users,cookies,request,close,PASSWORD,BRANDS};
}
module.exports={start,PASSWORD,BRANDS};
