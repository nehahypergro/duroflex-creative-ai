'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-099. Before: without CREATIVE_AI_MAX_ESTIMATED_USD the per-project spend cap was
// US$100 (about ₹9,661), not the approved ₹1,00,000 (output/cost-tracking/approvals/testing-20261104.json). The
// hosted Studio was set by hand to US$1,035.037038 (₹1,00,000 at the tracked ₹96.6149 / USD rate).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {loadConfig}=require('../../lib/creative-ai/runtime/config');
const repo=path.resolve(__dirname,'../..');
async function workspace(t,{currency=false,approval=null}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qa-b-cap-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'output/cost-tracking/approvals'),{recursive:true});
 if(currency)await fs.copyFile(path.join(repo,'output/cost-tracking/currency.json'),path.join(root,'output/cost-tracking/currency.json'));
 if(approval)await fs.writeFile(path.join(root,'output/cost-tracking/approvals/testing-20261104.json'),JSON.stringify(approval));
 return root;
}
function withoutEnv(t){const saved=process.env.CREATIVE_AI_MAX_ESTIMATED_USD;delete process.env.CREATIVE_AI_MAX_ESTIMATED_USD;t.after(()=>{if(saved===undefined)delete process.env.CREATIVE_AI_MAX_ESTIMATED_USD;else process.env.CREATIVE_AI_MAX_ESTIMATED_USD=saved;});}

test('DEF-099: the default per-project cap is the approved ₹1,00,000, from the tracked rate (as on the hosted Studio)',async t=>{
 withoutEnv(t);
 const cap=loadConfig(await workspace(t,{currency:true})).estimatedSpend;
 assert.equal(cap.maxUsd,1035.037038);
 // The approval file (kept locally, not in Git) gives the same amount at its own dated rate.
 const approved=loadConfig(await workspace(t,{approval:{version:1,currency:'INR',perProjectInr:100000,fx:{usdToInr:96.6149,rateDate:'2026-10-09'},maxUsd:1035.037038}})).estimatedSpend;
 assert.equal(approved.maxUsd,1035.037038);
});

test('DEF-099: an explicit setting still wins, and with no approval or rate the old US$100 stays as the safe fallback',async t=>{
 withoutEnv(t);
 assert.equal(loadConfig(await workspace(t)).estimatedSpend.maxUsd,100);
 const broken=await workspace(t,{approval:{perProjectInr:'lots',fx:{usdToInr:0}}});assert.equal(loadConfig(broken).estimatedSpend.maxUsd,100);
 process.env.CREATIVE_AI_MAX_ESTIMATED_USD='250';assert.equal(loadConfig(await workspace(t,{currency:true})).estimatedSpend.maxUsd,250);
});

test('DEF-099: earlier jobs keep the cap pinned in their own budget',async t=>{
 withoutEnv(t);const root=await workspace(t,{currency:true}),{JobStore}=require('../../lib/creative-ai/runtime/store'),store=new JobStore(path.join(root,'jobs'));
 const old=await store.create({brandId:'brand-qa-a'},{jobTimeoutMs:60000,maxReasoningCalls:2,estimatedSpend:{maxUsd:100,reasoningUsd:1,imageUsd:1}},[]);
 const fresh=await store.create({brandId:'brand-qa-b'},{...loadConfig(root),jobTimeoutMs:60000},[]);
 assert.equal((await store.read(old.id)).budget.estimatedSpend.maxUsd,100);assert.equal((await store.read(fresh.id)).budget.estimatedSpend.maxUsd,1035.037038);
});
