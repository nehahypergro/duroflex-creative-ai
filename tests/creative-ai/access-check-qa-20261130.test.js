'use strict';
// QA 30 Nov 2026 (group C), DEF-281: the OpenAI access check (/v1/models) at the start of every run. An unexpected answer
// (200 {} or a non-JSON body) threw "Cannot read properties of undefined (reading 'map')", and a timeout threw a raw
// TimeoutError; the run saved that raw JavaScript message as the job error. The check now validates the answer and returns
// {configured:false, reason:'OpenAI account access check failed.'} (with a plain detail) instead of throwing. No paid calls.
const test=require('node:test'),assert=require('node:assert/strict');
const {OpenAIProvider}=require('../../lib/creative-ai/runtime/provider');
const json=(status,body)=>new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
function stub(t,answer){const offline=global.fetch;global.fetch=async(input,options)=>{const url=new URL(typeof input==='string'?input:input.url);if(url.hostname==='api.openai.com'&&url.pathname==='/v1/models')return answer();return offline(input,options);};t.after(()=>{global.fetch=offline;});}
const provider=()=>new OpenAIProvider({apiKey:'sk-qa-stub-not-a-real-key',reasoningModel:'gpt-6-luna',imageModel:'gpt-image-2',roleModels:{'lean-review':{model:'gpt-6.1-sol'}}});
for(const [name,answer,detail] of [
 ['an empty object',()=>json(200,{}),/unexpected answer/],
 ['a list that is not a list',()=>json(200,{data:'gpt-6-luna'}),/unexpected answer/],
 ['models without IDs',()=>json(200,{data:[null,{id:7}]}),/unexpected answer/],
 ['a body that is not JSON',()=>new Response('<html>gateway</html>',{status:200}),/unexpected answer/],
 ['a timeout',()=>{throw new DOMException('The operation was aborted due to timeout','TimeoutError');},/did not answer in time/],
 ['a dropped connection',()=>{throw new TypeError('fetch failed');},/could not be reached/]
])test('an access check that gets '+name+' says so plainly instead of throwing',async t=>{
 stub(t,answer);
 const out=await provider().checkAccess();
 assert.equal(out.configured,false);assert.equal(out.reason,'OpenAI account access check failed.');assert.match(out.detail,detail);
 assert.doesNotMatch(JSON.stringify(out),/Cannot read|TypeError|TimeoutError|undefined/);
});
test('a normal answer is unchanged',async t=>{
 stub(t,()=>json(200,{data:[{id:'gpt-6-luna'},{id:'gpt-image-2'},{id:'gpt-6.1-sol'}]}));
 const out=await provider().checkAccess();
 assert.equal(out.configured,true);assert.deepEqual(out.missingReasoningModels,[]);assert.deepEqual(out.missingImageModels,[]);
 stub(t,()=>json(200,{data:[{id:'gpt-6-luna'}]}));
 const missing=await provider().checkAccess();assert.equal(missing.configured,false);assert.deepEqual(missing.missingImageModels,['gpt-image-2']);
});
test('the run records a plain access failure, not a JavaScript error',async t=>{
 stub(t,()=>json(200,{}));
 const access=await provider().checkAccess(),failure=require('../../lib/creative-ai/runtime/provider-access').failure(access);
 assert.doesNotMatch(failure.message,/Cannot read|map|undefined/);
});
