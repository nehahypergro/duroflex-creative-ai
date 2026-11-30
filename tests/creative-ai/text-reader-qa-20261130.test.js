'use strict';
// QA 30 Nov 2026 (group C), local text reader on the image check.
// DEF-280: a reader result with a null or malformed row ({status:'measured', rows:[null,{text:42},…]}) stopped the image
// check with "Cannot read properties of null (reading 'confidence')"; the design was left interrupted. Rows are now
// shape-checked and malformed ones are skipped.
// DEF-054 (engine side, S1): the hosted Linux server has no text reader, so text size, spelling, the story safe zone and
// the label close-up silently did not run and the design was shown as fully checked. Each new lean review now records
// visualReview.textReader = {available, reason, skipped}, and jobs pinning textReaderVersion 1 list each text check that
// could not run as "unable to verify" (still Ready when nothing else is wrong, but not "fully checked").
// Both brands; no paid calls. Failing before the fix.
const test=require('node:test'),assert=require('node:assert/strict');
const F=require('./lean-provider-fixture-qa-20261130');
const review=require('../../lib/creative-ai/runtime/review');

const MALFORMED=async()=>({status:'measured',rows:[null,{text:42},{text:'Comfort at home'},{text:'Comfort',box:'bad'},{box:{x:-5,y:2,width:1e9,height:NaN}},'x',{text:'Comfort at home',confidence:'high',box:{x:.1,y:.1,width:.5,height:.05}}]});
for(const brand of ['Duroflex','Sleepyhead']){
 test(brand+': malformed text reader rows are skipped and the image check finishes (DEF-280)',async t=>{
  const f=await F.fixture(t,{brand,ocr:MALFORMED,labelOcr:async()=>({status:'measured',rows:[{text:null},'x']})});F.startClock();
  await f.plan();await f.generate();
  const job=await f.store.read(f.id,{hydrate:false});
  assert.equal(job.status,'finished',job.error||'');assert.equal(job.results[0].visualReview.status,'completed');
  assert.equal(job.results[0].ready,true);assert.equal(job.results[0].visualReview.textReader.available,true);
 });
 test(brand+': with no text reader the review records what was not measured and is not shown as fully checked (DEF-054)',async t=>{
  const f=await F.fixture(t,{brand,story:true,ocr:async()=>({status:'unavailable',reason:'no-text-reader',rows:[]})});F.startClock();
  await f.plan();await f.generate();
  const job=await f.store.read(f.id,{hydrate:false}),r=job.results[0];
  assert.equal(job.runtimeConfig.textReaderVersion,1,'new lean jobs pin the text reader note');
  assert.deepEqual(r.visualReview.textReader,{available:false,reason:'no-text-reader',skipped:['text-size','copy-spelling','story-safe-zone']});
  assert.equal(r.ready,true,'nothing concrete is wrong, so the design is still deliverable');
  assert.equal(r.qualityVerified,false,'but it is not "fully checked"');
  for(const id of ['text-size','copy-spelling','story-safe-zone'])assert.equal(r.visualReview.checks.find(c=>c.id===id)?.result,'unable_to_verify',id);
  assert(r.visualReview.unverified.includes('story-safe-zone'));
  // The record reaches the job view unchanged (the page reads visualReview.textReader to say "Text not measured on this server").
  const {CreativeRuntime}=require('../../lib/creative-ai/runtime/engine'),view=await new CreativeRuntime({root:f.root,provider:{}}).view(f.id);
  assert.deepEqual(view.results[0].visualReview.textReader,r.visualReview.textReader);
 });
}
test('jobs admitted before the pin keep their result; the textReader record is still written',async t=>{
 const f=await F.fixture(t,{story:true,configPatch:c=>{delete c.textReaderVersion;},ocr:async()=>({status:'unavailable',reason:'no-text-reader',rows:[]})});F.startClock();
 await f.plan();await f.generate();
 const r=(await f.store.read(f.id,{hydrate:false})).results[0];
 assert.equal(r.qualityVerified,true);assert.equal(r.visualReview.checks.some(c=>c.id==='story-safe-zone'),false);
 assert.equal(r.visualReview.textReader.available,false);
});
test('a reader that measured nothing for the copy is "available" with nothing skipped',async t=>{
 const f=await F.fixture(t,{});F.startClock();
 await f.plan();await f.generate();
 assert.deepEqual((await f.store.read(f.id,{hydrate:false})).results[0].visualReview.textReader,{available:true,reason:null,skipped:[]});
});
test('a reader that throws is treated as unavailable, not as a failed check',async t=>{
 const f=await F.fixture(t,{ocr:async()=>{throw Error('swiftc: command not found');}});F.startClock();
 await f.plan();await f.generate();
 const job=await f.store.read(f.id,{hydrate:false});
 assert.equal(job.status,'finished',job.error||'');assert.equal(job.results[0].visualReview.textReader.available,false);assert.equal(job.results[0].visualReview.textReader.reason,'text-reader-failed');
});
test('cleanRows keeps only rows with words and a usable box',()=>{
 const rows=review.cleanRows([null,'x',{text:42},{text:'  '},{text:'Ok',confidence:'high'},{text:'Kept',confidence:0.9,box:{x:.1,y:.2,width:.3,height:.04}},{text:'No box',box:{x:'a',y:0,width:1,height:1}},{text:'Off',box:{x:-5,y:2,width:1e9,height:.1}}]);
 assert.deepEqual(rows,[{text:'Kept',confidence:0.9,box:{x:.1,y:.2,width:.3,height:.04}},{text:'No box'},{text:'Off'}]);
 assert.deepEqual(review.cleanRows({rows:1}),[]);
});
test('the macOS-only reader says why it is unavailable on another platform',async()=>{
 const platform=Object.getOwnPropertyDescriptor(process,'platform');Object.defineProperty(process,'platform',{value:'linux'});
 try{const r=await review.ocr('/nonexistent.png');assert.equal(r.status,'unavailable');assert.equal(r.reason,'no-text-reader');assert.deepEqual(r.rows,[]);}
 finally{Object.defineProperty(process,'platform',platform);}
});
