'use strict';
// QA 30 Nov 2026 (group C), DEF-356 (S2): a hosted job (creative-d62dda65…, about ₹23 lost) failed planning with "Invalid
// guidance decision IDs; not rule IDs: creativeDirection.rule": the planner wrote a decision for a sub-key of the
// creativeDirection input section. The 22 Nov / 25 Nov rule drops a decision named after an input section (exact name or
// another spelling); a dotted or suffixed sub-key of a section ("creativeDirection.rule", "creativeDirection.cast",
// "marketing.copy", "productScale_note") is now dropped and listed the same way. Any other unknown ID still fails and the
// error names it. Both brands; no paid calls. Failing before the fix.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture,square}=require('./lean-marketing-fixture');
const IDS={Duroflex:'brand-1923d633-e03e-44cc-84b2-bbfb5c152710',Sleepyhead:'brand-3a5870df-d114-43eb-ba02-e5d8c3c729de'};
const raw=brand=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../output/creative-ai/brands',IDS[brand],'creative-direction.json'),'utf8'));
const pinned=brand=>brandId=>({version:1,brandId,sha256:'f'.repeat(64),direction:{...raw(brand),brandId},range:null,at:'2026-11-25T00:00:00.000Z'});
const add=ids=>out=>{for(const id of ids)out.guidanceDecisions.push({id,decision:'apply',reason:'Applied as written'});};
for(const brand of Object.keys(IDS)){
 test(brand+': decisions for a dotted or suffixed sub-key of an input section are dropped and listed (live: creativeDirection.rule)',async t=>{
  const notes=['creativeDirection.rule','creativeDirection.cast','marketing.copy','creativeDirection_shoot','marketing[0]'];
  const f=await fixture(t,{brand,selection:[square(1)],direction:pinned(brand),planEdit:add(notes)});
  assert.equal(f.planError,null,String(f.planError?.message));
  assert.deepEqual(f.records[0].droppedDecisions,notes);
 });
 test(brand+': other unknown IDs still fail and are named, including a dotted ID that is not an input section',async t=>{
  const f=await fixture(t,{brand,selection:[square(1)],direction:pinned(brand),planEdit:add(['made-up.rule','creativeDirectionality'])});
  assert.match(String(f.planError?.message),/Invalid guidance decision IDs; not rule IDs: made-up\.rule, creativeDirectionality\./);
 });
}
