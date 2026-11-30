'use strict';
// QA 30 Nov 2026 (group C), DEF-358 (S2): Edit with AI → the one product check per version said "passed" for a hosted
// version (creative-edb14e52…) whose mattress cover had been recoloured deep red. The check compared the product with the
// version before the edit and allowed "lighting", and nothing told it that a request to change something else never
// permits the product's own colour or material to change. New edits pin productCheck.colourCheckVersion 1: the product
// requirement and the instructions explicitly compare the product's colour, fabric or material and pattern with the official
// reference angles. The model's judgement cannot be measured offline; this test asserts that the check request carries the
// instruction. Earlier edits keep their saved request. Both brands; no paid calls. Failing before the fix.
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture:editFixture}=require('./helpers/lean-ai-edit-fixture.cjs');
const sku=require('../../lib/creative-ai/lean/sku-check');
for(const brand of ['Duroflex','Sleepyhead'])test(brand+': a new edit version\'s product check compares the product colour and material with the official angles',async t=>{
 const f=await editFixture(t,brand);
 const created=await f.api('/creative-ai/api/jobs/'+f.job.id+'/ai-edits',{...f.unit,instruction:'Make the wall deep red',requestKey:'edit-colour-qa-0001',sourceVersionId:'original',expectedVersionId:'original'});
 assert.equal(created.status,202,JSON.stringify(created.body));const saved=await f.done(created.body.id);
 assert.equal(f.checks.length,1);const req=f.checks[0],product=req.input.requirements.find(r=>r.id==='product').expected;
 assert.equal(req.input.colourCheckVersion,1);
 assert.match(product,/colour/i);assert.match(product,/official reference angle/i);assert.match(product,/material/i);
 assert.match(product,/unless the request explicitly asks to change the product's own colour or material/i);
 assert.match(req.instructions,/a request to change something else .* never permits the product's own colour or material to change/i);
 const child=await f.runtime.refinements.store(f.job.id).read(saved.id);assert.equal(child.leanEdit.productCheck.colourCheckVersion,1,'pinned on the edit at Send');
 assert.deepEqual(req.input.requirements.map(r=>r.id),['product','extra-products','invented-wording','unchanged-wording','request-done','edit-damage'],'the checked items are unchanged');
});
test('an edit sent before the pin keeps its saved check wording',()=>{
 const record={input:{product:{name:'X'}},plan:{pages:[]},placementId:'p'};
 const old=sku.editContract({record,instruction:'x',productAngles:2,logo:false}),now=sku.editContract({record,instruction:'x',productAngles:2,logo:false,colourCheck:true});
 assert.equal(old.colourCheckVersion,undefined);assert.doesNotMatch(old.requirements[0].expected,/explicitly asks to change the product's own colour/);
 assert.match(now.requirements[0].expected,/explicitly asks to change the product's own colour/);
 assert.equal(sku.editInstructionsFor({colourCheckVersion:undefined}),sku.editInstructions);assert.notEqual(sku.editInstructionsFor({colourCheckVersion:1}),sku.editInstructions);
});
