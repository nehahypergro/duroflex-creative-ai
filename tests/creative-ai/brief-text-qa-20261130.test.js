'use strict';
// QA audit, 30 Nov 2026 (Neha approved the fixes).
// DEF-357: the brief panel cut "Instagram post for the Duropedic Airboost 6.8 mattress…" at "Airboost 6." (hosted design
// creative-6e7922e7): the ask was the text up to the first full stop, even between two digits.
// DEF-197 (offer dates): "2030-02-30" passed as an offer date (Date.parse rolls it to 2 March 2030) and could reach the
// artwork brief. Dates are now checked by year, month and day.
// DEF-085: errors read "… Error CA-101 · Reference CAI-…"; users read the code as the failure (Poonam, 24 Nov). The plain
// sentence comes first and the code is a small support reference.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const M=require('../../public/creative-ai/studio-model.js');
const root=path.resolve(__dirname,'../..');

test('DEF-357: the brief ask never splits between digits',()=>{
 assert.equal(typeof M.briefAsk,'function');
 for(const name of ['Duropedic Airboost 6.8','Sleepyhead Original 3.0']){
  const text='Instagram post for the '+name+' mattress. Show the layers in a calm bedroom.';
  assert.equal(M.briefAsk(text),'Instagram post for the '+name+' mattress.');
 }
 assert.equal(M.briefAsk('Instagram post for the Duropedic Airboost 6.8'),'Instagram post for the Duropedic Airboost 6.8');
 assert.equal(M.briefAsk('Make a Diwali banner! Use the offer.'),'Make a Diwali banner!');
 assert.equal(M.briefAsk('Price ₹12,499.00 only. Shop now.'),'Price ₹12,499.00 only.');
 assert.equal(M.briefAsk('A banner for 2.5 seater sofas\nwith the offer.'),'A banner for 2.5 seater sofas');
 assert.equal(M.briefAsk(''),'');
});

function offerDraft(start,end){
 const d=M.startAssetDraft('brand-qa-test',['instagram-post']);
 Object.assign(d,{brief:'Offer post',objective:'Purchase',messageType:'Offer / price / EMI',focus:'product',productId:'product-qa',productName:'QA Mattress',variant:'1'});
 Object.assign(d.outputs[0].staticValues||(d.outputs[0].staticValues={}),{promotionMode:'Yes',offer:'Flat 10% off',offerSku:'QA Mattress',offerValidity:'Date range',offerStart:start,offerEnd:end,terms:'None'});
 return d;
}
test('DEF-197: an impossible offer date is refused with a clear message; real dates pass',()=>{
 const key=(d,n)=>'static-'+d.outputs[0].id+'-'+n;
 for(const [start,end] of [['2030-02-30','2030-03-10'],['2030-02-10','2030-04-31'],['2029-02-29','2029-03-10'],['2030-13-01','2030-12-31'],['2030-00-10','2030-12-31']]){
  const d=offerDraft(start,end),e=M.validateBrief(d);
  const bad=[key(d,'offerStart'),key(d,'offerEnd')].find(k=>e[k]);
  assert.ok(bad,start+' / '+end+' must be refused');assert.match(e[bad],/real (calendar )?date/i);
 }
 for(const [start,end] of [['2028-02-29','2028-03-10'],['2030-02-28','2030-03-31'],['2030-12-31','2031-01-01']]){
  const d=offerDraft(start,end),e=M.validateBrief(d);
  assert.equal(e[key(d,'offerStart')],undefined,start);assert.equal(e[key(d,'offerEnd')],undefined,end);
 }
 // The campaign-level offer dates on the brief form get the same check.
 const d=offerDraft('2030-02-10','2030-03-10');d.details={offerStart:'2030-02-30',offerEnd:'2030-03-10'};
 assert.match(M.validate(d).offerStart||'',/real (calendar )?date/i);
 d.details={offerStart:'2030-02-28',offerEnd:'2030-03-10'};assert.equal(M.validate(d).offerStart,undefined);
});

test('DEF-085: an error shows the plain sentence first and the code as a small support reference',()=>{
 const sandbox={window:{},console};vm.runInNewContext(fs.readFileSync(path.join(root,'public/creative-ai/canvas-model.js'),'utf8'),sandbox);const m=sandbox.window.CreativeCanvasModel;
 const shown=m.clientError({status:400,message:'Choose a supported message type.',clientCode:'CA-101',reference:'CAI-B62C4FB84196'},'readiness');
 assert.match(shown,/^Choose a supported message type\./,'plain sentence first');
 assert.doesNotMatch(shown,/Error CA-101/,'the code is not presented as the error');
 assert.match(shown,/Support reference: CA-101 · CAI-B62C4FB84196/);
 // A message that already carries a reference keeps exactly one reference, old saved wording included.
 assert.equal((m.clientError(shown).match(/CAI-B62C4FB84196/g)||[]).length,1);
 assert.match(m.clientError('We couldn’t finish this design. Error CA-201 · Reference CAI-ABCDEF123456'),/Support reference: CA-201 · CAI-ABCDEF123456/);
 // The page draws the reference smaller than the sentence.
 assert.equal(typeof m.errorHtml,'function');
 const html=m.errorHtml(shown);
 assert.match(html,/^Choose a supported message type\.\s*<small class="error-reference">Support reference: CA-101 · CAI-B62C4FB84196<\/small>$/);
 assert.equal(m.errorHtml('<b>x</b>'),'&lt;b&gt;x&lt;/b&gt;');
});
