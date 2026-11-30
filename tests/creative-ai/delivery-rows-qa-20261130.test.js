'use strict';
// QA audit, 30 Nov 2026 (Neha approved the fixes).
// DEF-112: "Did it deliver?" showed every row Delivered on designs that had failed a check: text-size, slot-purpose,
// set-rules, reference-backdrop, pointers and the brand rules were not in any row (27 of 273 saved images; live:
// creative-26825463, status "clear mismatch", every row Delivered).
// DEF-113: the Logo row counted only check IDs starting with "logo", so a failed brand logo rule
// (brand-req-logo-integrity) still read "Logo ✓ Delivered".
// DEF-054 (page side): on a server with no text reader the text checks never run and the panel looked clean. Group C
// records visualReview.textReader = {available:false, reason:'no-text-reader', skipped:[…]} on new lean reviews; the
// panel then says the text was not measured. Older reviews (no field) show nothing new.
// Every check ID below was read (read-only) from the 273 saved image reviews in output/creative-ai/jobs on 30 Nov 2026.
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../../public/creative-ai/studio-model.js');

const SAVED_IDS=['background-colour','brand-authentic-logo','brand-brand-font-specification','brand-campaign-clarification','brand-identity-fonts','brand-identity-mark','brand-logo-treatment','brand-palette-specification','brand-product-fidelity','brand-real-copy-space','brand-req-coherent-design','brand-req-colour-source','brand-req-logo-integrity','brand-req-typeface','brand-truthful-claims','brand-voice-claims','breathing-space','campaign-copy','copy-0','copy-1','copy-7','copy-spelling','correction-integrity','label-wording','layout','logo','logo-omitted','people-casting','people-scale','physical-realism','placement-aplus-picture-jobs','placement-carousel-picture-jobs','placement-composition-layout','placement-creative-reference','placement-custom:studio-carousel-portrait-slide-01-layout','placement-custom:studio-social-story-layout','placement-custom:studio-pdp-pack-slot-04-layout','placement-display-banner-policy-v1','placement-feature-demonstration','placement-pdp-brief-supplied-offers','placement-pdp-distinct-purpose','placement-pdp-evidence-fit','placement-pdp-gallery-context','placement-pdp-optional-slot-fallback','placement-pdp-original-website-technology','placement-pdp-proof-boundary','placement-pdp-review-boundary','placement-pdp-test-source-authority','placement-placement-logo-custom_studio-web-banner','placement-placement-logo-custom_studio-carousel-portrait-slide-01','placement-placement-logo-custom_recipe-marketplace-module-amazon-aplus-premium-01','placement-review-checklist','placement-story-layout','placement-web-hero-layout','pointers','product','product-construction','product-feature-1','product-feature-12','product-label','product-texture','reference-backdrop','scene-type','set-rules','slot-purpose','spatial-layout','story-safe-zone','structure','text-size'];
const OK=id=>({id,name:'Check',result:'no_mismatch'});

test('DEF-112: every saved check ID that fails or is unsure shows in a row that is not Delivered',()=>{
 const hidden=[];
 for(const id of SAVED_IDS)for(const [result,state] of [['clear_mismatch','check'],['unable_to_verify','unsure']]){
  // The failing check sits among passing checks, as on a real design.
  const checks=[OK('copy-0'),OK('product'),OK('logo'),OK('physical-realism'),OK('layout'),{id,name:'Check',result,...(result==='clear_mismatch'?{evidence:'Seen: '+id}:{})}];
  const rows=M.deliveryRows(checks);
  if(!rows.some(r=>r.state===state))hidden.push(id+' ('+result+')');
 }
 assert.deepEqual(hidden,[],'these failed or unsure checks were hidden behind Delivered rows');
});

test('DEF-112: the saved creative-0b42f3b9 case (fails only text-size) is not shown as all Delivered',()=>{
 const rows=M.deliveryRows([OK('copy-0'),OK('product'),OK('logo'),OK('physical-realism'),OK('layout'),OK('slot-purpose'),{id:'text-size',name:'Text size for the viewing size',result:'clear_mismatch',evidence:'"Removable back" is about 28 px tall; it needs at least 31 px.'}]);
 const bad=rows.filter(r=>r.state==='check');
 assert.equal(bad.length,1);assert.match(bad[0].note,/Removable back/);
});

test('DEF-113: a failed brand logo rule makes the Logo row "Check", not Delivered',()=>{
 for(const id of ['brand-req-logo-integrity','brand-authentic-logo','brand-logo-treatment','brand-identity-mark']){
  const rows=M.deliveryRows([OK('copy-0'),OK('logo'),OK('product'),{id,name:'Brand requirement',result:'clear_mismatch',evidence:'The wordmark is stretched.'}]);
  const logo=rows.find(r=>r.name==='Logo');
  assert.equal(logo?.state,'check',id+' is a logo rule');assert.match(logo.note,/wordmark/);
 }
 // The live hosted case: the only failed check was brand-req-logo-integrity.
 const live=M.deliveryRows([OK('copy-0'),OK('campaign-copy'),OK('product'),OK('logo'),OK('physical-realism'),OK('layout'),OK('structure'),OK('brand-req-typeface'),{id:'brand-req-logo-integrity',name:'Brand requirement',result:'clear_mismatch',evidence:'Logo recoloured'}]);
 assert.notDeepEqual(live.map(r=>r.state).filter(s=>s!=='ok'),[],'the live design is not all Delivered');
});

test('rows that existed keep their meaning (product, brand look, layout, looks real)',()=>{
 assert.deepEqual(M.deliveryRows([{id:'background-colour',result:'clear_mismatch',evidence:'Light blue wall'},OK('scene-type'),OK('breathing-space'),OK('product-texture')]).map(r=>[r.name,r.state]),[['Product','ok'],['Brand look','check'],['Layout','ok']]);
 assert.equal(M.deliveryRows([{id:'label-wording',result:'clear_mismatch',evidence:'Airbost'},OK('copy-0')]).find(r=>r.name==='Words').state,'ok');
 assert.equal(M.deliveryRows([{id:'people-scale',result:'clear_mismatch',evidence:'Too big'}]).find(r=>r.name==='Looks real').state,'check');
 assert.deepEqual(M.deliveryRows([]),[]);
});

test('DEF-054: with no text reader the panel says the text was not measured; older reviews are unchanged',()=>{
 const checks=[OK('copy-0'),OK('product'),OK('logo'),OK('layout')];
 const off=M.deliveryRows(checks,{textReader:{available:false,reason:'no-text-reader',skipped:['text-size','copy-spelling','story-safe-zone']}});
 const row=off.find(r=>r.state==='unmeasured');
 assert.ok(row,'a "not measured" row is shown');assert.match(row.label,/Text not measured on this server/);assert.match(row.note,/text size/i);assert.match(row.note,/spelling/);assert.match(row.note,/story safe zone/);
 assert.equal(off.filter(r=>r.state==='ok').length,4,'the measured rows stay as they were');
 // Field absent (older jobs) or reader present: nothing new.
 assert.deepEqual(M.deliveryRows(checks),M.deliveryRows(checks,{}));
 assert.ok(!M.deliveryRows(checks).some(r=>r.state==='unmeasured'));
 assert.ok(!M.deliveryRows(checks,{textReader:{available:true,skipped:[]}}).some(r=>r.state==='unmeasured'));
 // Group C (30 Nov 2026) also lists the skipped text checks as "unable to verify": they are the "not measured" row, not
 // a "Not sure" on Words.
 const listed=M.deliveryRows([...checks,{id:'copy-spelling',result:'unable_to_verify'},{id:'text-size',result:'unable_to_verify'}],{textReader:{available:false,reason:'no-text-reader',skipped:['text-size','copy-spelling']}});
 assert.equal(listed.find(r=>r.name==='Words').state,'ok');assert.equal(listed.filter(r=>r.name==='Readable text').length,1);assert.equal(listed.find(r=>r.name==='Readable text').state,'unmeasured');
 // A text check that did run and failed is never hidden by the note.
 const failed=M.deliveryRows([...checks,{id:'text-size',result:'clear_mismatch',evidence:'Too small'}],{textReader:{available:false,reason:'no-text-reader',skipped:['copy-spelling']}});
 assert.ok(failed.some(r=>r.state==='check'&&/Too small/.test(r.note)));
});
