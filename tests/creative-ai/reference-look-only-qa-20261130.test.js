'use strict';
// QA 30 Nov 2026 (group C), DEF-278: a creative reference with only "look" chosen. The reading model leaves layout and idea
// empty (the live 25 Nov behaviour). The 25 Nov fix made validateReading(r, use) accept that, but the strict response schema
// still refused "" ("$.layout: invalid string length"), so the reading was repaired once (paid) and planning failed for the
// whole design. The schema now accepts empty parts; validateReading still requires the parts the user chose. The request
// sent to the provider (and so its saved request identity) is unchanged. Both brands; no paid calls. Failing before.
const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');
const F=require('./lean-provider-fixture-qa-20261130');
const cr=require('../../lib/creative-ai/runtime/creative-reference');

async function withReference(f,use){
 const img='data:image/png;base64,'+(await sharp({create:{width:400,height:300,channels:3,background:'#aa6633'}}).png().toBuffer()).toString('base64');
 const saved=await cr.save(f.root,f.job.intake.brandId,{imageData:img,name:'ref.png',use});
 await f.store.update(f.id,j=>{j.intake.creativeReference={...saved,use};j.runtimeConfig.creativeReferenceVersion=1;return j;});
 f.context.intake=(await f.store.read(f.id)).intake;
}
const answer=extra=>n=>F.json(200,F.completed('resp_ref_'+n,{layout:'',look:'Warm daylight, soft beige palette',idea:'',avoid:['Copying the reference logo'],...extra}));
for(const brand of ['Duroflex','Sleepyhead'])test(brand+': a "look only" reference reading with empty layout and idea is accepted without a repair',async t=>{
 let wire=null;
 const f=await F.fixture(t,{brand,answers:{reference:(n,c)=>{wire=c.body.text.format.schema;return answer({})(n);}}});F.startClock();
 await withReference(f,['look']);
 await f.plan();
 assert.equal(f.sent.reference,1,'one reading, no repair');
 const job=await f.store.read(f.id,{hydrate:false});assert.notEqual(job.status,'failed',job.error||'');
 assert.equal(f.sent.planning,1,'planning went ahead');
 assert.deepEqual(wire,{type:'object',additionalProperties:false,required:['layout','look','idea','avoid'],properties:{layout:{type:'string'},look:{type:'string'},idea:{type:'string'},avoid:{type:'array',maxItems:20,items:{type:'string'}}}},'the provider gets the same schema as before, so saved request identities stay the same');
});
test('the chosen part must still be written',async t=>{
 const f=await F.fixture(t,{answers:{reference:n=>F.json(200,F.completed('resp_ref_'+n,{layout:'Product right',look:'',idea:'',avoid:[]}))}});F.startClock();
 await withReference(f,['look']);
 await assert.rejects(f.plan(),/Reference look must be a short description/);
 assert.equal(f.sent.reference,2,'refused, repaired once, then stopped as before');
});
test('the reading schema accepts empty parts; the validator decides which are required',()=>{
 const check=require('../../lib/creative-ai/marketing-strategist/schema-validator').check;
 const r={layout:'',look:'Warm',idea:'',avoid:[]};
 assert.deepEqual(check(cr.readingSchema,r),[]);
 assert.doesNotThrow(()=>cr.validateReading(r,['look']));
 assert.throws(()=>cr.validateReading(r,['look','layout']),/layout/);
 assert.throws(()=>cr.validateReading(r),/layout/,'without a choice all three are required as before');
});
