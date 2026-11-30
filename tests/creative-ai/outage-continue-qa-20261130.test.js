'use strict';
// QA 30 Nov 2026 (group C), DEF-276: during a provider outage a step's request and its one retry both got a complete 429/5xx
// answer (saved, not charged by the provider). When the service came back, Continue replayed those two saved failures and
// sent nothing, for the planner and for the picture, so the project could never finish (only a new project helped).
// New lean jobs pin outageContinueVersion 1: after such a pair, an explicit Continue moves to one fresh request (with its own
// identity and reservation), the same shape as the 25 Nov window-cancel rule. Automatic replay (no new Continue) still sends
// nothing, and a request whose outcome is unknown is still reconciled, never duplicated. Both brands; no paid calls.
const test=require('node:test'),assert=require('node:assert/strict');
const transport=require('../../lib/creative-ai/runtime/reasoning-transport'),{fingerprint}=require('../../lib/creative-ai/art-director');
const F=require('./lean-provider-fixture-qa-20261130');

const done={id:'resp_after_outage',status:'completed',output:[{content:[{type:'output_text',text:'{"ok":true}'}]}]};
const failure=(status=503)=>({version:1,operation:'plan',attempt:0,httpFailure:{status,errorCode:'server_error',errorType:null,parameter:null,creditsExhausted:false,retryable:true,chargeStatus:'unknown',retryNotBefore:0}});
function memory(entries){const saved=new Map(entries),reserved=[];return {reserved,budget:{reserve:async(k,key)=>reserved.push(key),loadResponse:async(k,key)=>saved.get(key),saveResponse:async(k,key,v)=>saved.set(key,v),waiting:async()=>{},remainingMs:async()=>40*60e3}};}
const key='7'.repeat(64),httpKey=fingerprint({operation:'plan',attempt:0,httpRetry:1});
function args(budget,extra){const calls={sends:0};return {calls,args:{key,operation:'plan',attempt:0,budget,durablePending:true,prepare:async()=>{},send:async()=>{calls.sends++;return {ok:true,json:async()=>done};},sleep:async()=>{},...extra}};}

test('transport: an explicit Continue after a saved 503 and its saved 503 retry sends one fresh request',async()=>{
 const m=memory([[key,failure(503)],[httpKey,failure(503)]]),{calls,args:a}=args(m.budget,{outageContinue:true});
 await assert.rejects(transport(a),/Reasoning provider request failed \(503\)/);assert.equal(calls.sends,0,'automatic replay sends nothing');
 const out=await transport({...a,continuation:1});
 assert.equal(out.json.id,'resp_after_outage');assert.equal(calls.sends,1);
 assert.equal(out.requestKey,fingerprint({operation:'plan',attempt:0,continuationRetry:1}));assert.deepEqual(m.reserved,[out.requestKey]);
 assert.equal((await transport({...a,continuation:1})).json.id,'resp_after_outage');assert.equal(calls.sends,1,'the same Continue replays its saved answer');
});
test('transport: 429 with Retry-After counts the same; a credits-exhausted or non-retryable failure never moves on',async()=>{
 const ok=memory([[key,failure(429)],[httpKey,failure(500)]]),o=args(ok.budget,{outageContinue:true});
 assert.equal((await transport({...o.args,continuation:1})).json.id,'resp_after_outage');
 const credits=memory([[key,{...failure(429),httpFailure:{...failure(429).httpFailure,creditsExhausted:true,retryable:false}}]]),c=args(credits.budget,{outageContinue:true,continuation:1});
 await assert.rejects(transport(c.args),/credits are exhausted/);assert.equal(c.calls.sends,0);
 const bad=memory([[key,{...failure(400),httpFailure:{...failure(400).httpFailure,retryable:false}}]]),b=args(bad.budget,{outageContinue:true,continuation:1});
 await assert.rejects(transport(b.args),/\(400\)/);assert.equal(b.calls.sends,0);
});
test('transport: a planner cancelled at its limit whose backup got a 503 also moves on after Continue',async()=>{
 const second=fingerprint({operation:'plan',attempt:0,callTimeLimitRetry:1});
 const m=memory([[key,{version:1,operation:'plan',attempt:0,json:{id:'resp_slow',status:'cancelled',output:[]},cancellation:{reason:'call-time-limit',limitMs:600000}}],[second,{...failure(503)}]]),{calls,args:a}=args(m.budget,{outageContinue:true,continuation:1});
 assert.equal((await transport(a)).json.id,'resp_after_outage');assert.equal(calls.sends,1);
});
test('transport: jobs without the pin keep replaying the saved failures',async()=>{
 const m=memory([[key,failure(503)],[httpKey,failure(503)]]),{calls,args:a}=args(m.budget,{continuation:1});
 await assert.rejects(transport(a),/\(503\)/);assert.equal(calls.sends,0);
});

for(const brand of ['Duroflex','Sleepyhead']){
 test(brand+': planner outage, then the service returns: Continue plans the design',async t=>{
  const f=await F.fixture(t,{brand,answers:{planning:n=>n<2?F.plain503():undefined}});F.startClock();
  await assert.rejects(f.plan(),/\(503\)/);assert.equal(f.sent.planning,2);
  await assert.rejects(f.plan(),/\(503\)/);assert.equal(f.sent.planning,2,'without Continue nothing new is sent');
  await f.cont();await f.plan();
  assert.equal(f.sent.planning,3,'one fresh planner request after Continue');
 });
 test(brand+': picture outage, then the service returns: Continue draws the design',async t=>{
  const f=await F.fixture(t,{brand,answers:{image:n=>n<2?F.plain503():undefined}});F.startClock();
  const failed=async()=>{await f.generate().catch(()=>{});const j=await f.store.read(f.id,{hydrate:false});assert.equal(j.status,'failed');assert.match(j.error,/Image provider request failed \(503\)/);};
  await f.plan();await failed();assert.equal(f.sent.image,2);
  await failed();assert.equal(f.sent.image,2,'without Continue nothing new is sent');
  await f.cont();await f.generate();
  const job=await f.store.read(f.id,{hydrate:false});
  assert.equal(f.sent.image,3,'one fresh picture request after Continue');assert.equal(job.results[0].visualReview.status,'completed');assert.equal(job.results[0].ready,true);
 });
}
