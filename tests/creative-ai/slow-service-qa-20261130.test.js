'use strict';
// QA 30 Nov 2026 (group C), DEF-279: AGENTS.md "Provider fallbacks (8 November 2026)" says that when the backup planner is
// also slow the job stops "with a clear 'AI service is slow' message". In the isolated run the main planner stalled past its
// wait, the backup (sent directly) timed out too, and the job said "Planning could not prepare artwork: The agent request
// exceeded its time limit", shown as the generic "We couldn't finish this design". Both brands; no paid calls. Failing before.
const test=require('node:test'),assert=require('node:assert/strict');
const F=require('./lean-provider-fixture-qa-20261130');
const {clientError}=require('../../public/creative-ai/canvas-model.js');
const stalled=(n,c)=>c.body.background?F.json(200,{id:'resp_plan_slow',status:'queued'}):(()=>{throw F.TIMEOUT();})();
for(const brand of ['Duroflex','Sleepyhead'])test(brand+': when the main planner and its backup are both too slow, the job says the AI service is slow',async t=>{
 const f=await F.fixture(t,{brand,answers:{planning:stalled}});F.startClock();
 let error=null;try{await f.plan();}catch(e){error=e;await f.runtime.recordFailure(f.id,e);}
 assert(error,'planning stops');assert.equal(error.code,'AI_SERVICE_SLOW');
 assert.deepEqual(f.posts.filter(p=>p.startsWith('planning')),['planning:gpt-6.1-sol:bg','planning:gpt-6-luna'],'main planner, then its backup; nothing more is sent');
 const job=await f.store.read(f.id,{hydrate:false});
 assert.match(job.error,/AI service is slow/);
 const shown=clientError(job.error,'generation');
 assert.match(shown,/AI service is slow/,'the page shows the plain slow-service sentence');assert.match(shown,/brief/);
 assert.doesNotMatch(shown,/couldn’t finish this design\. Your brief is saved\. Check status/);
});
test('a single slow request without a backup keeps its existing time-limit message',async t=>{
 const f=await F.fixture(t,{answers:{planning:()=>{throw F.TIMEOUT();}},configPatch:c=>{c.reasoningBackground=false;c.reasoningStore=false;}});F.startClock();
 await assert.rejects(f.plan(),e=>/exceeded its time limit/.test(e.message)&&!/AI service is slow/.test(e.message));
});
