'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-197 (admin saved views) and DEF-199 (admin Requests From/To).
// Before: a saved view accepted an impossible day (2030-02-30 is read as 2 March), and From later than To on
// Requests silently showed an empty list with no explanation.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const {start}=require('./helpers/qa-20261130-server.cjs');
let s;
before(async()=>{s=await start({studio:false});});
after(()=>s?.close());

test('DEF-199: From later than To is refused with a plain message on Requests, Usage and Overview',async()=>{
 for(const p of ['requests','costs','operations/overview']){
  const r=await s.request('/admin/api/'+p+'?from=2026-11-20&to=2026-11-01',{as:'admin'}),body=await r.json();
  assert.equal(r.status,400,p+' '+JSON.stringify(body));assert.match(body.error,/From .*after.*To/i,p);
  const ok=await s.request('/admin/api/'+p+'?from=2026-11-01&to=2026-11-01',{as:'admin'});assert.equal(ok.status,200,p+': the same day is a valid range');
 }
 const impossible=await s.request('/admin/api/requests?from=2030-02-30',{as:'admin'});assert.equal(impossible.status,400);
});

test('DEF-197: a saved view refuses an impossible calendar day or a reversed range, and keeps a real one',async()=>{
 const save=filters=>s.request('/admin/api/dashboard-views',{as:'admin',method:'POST',body:{name:'QA view',tab:'requests',period:'custom',filters}});
 for(const filters of [{from:'2030-02-30'},{to:'2026-13-01'},{from:'2026-11-31'},{from:'2026-11-20',to:'2026-11-01'}]){
  const r=await save(filters),body=await r.json();assert.equal(r.status,400,JSON.stringify(filters)+' '+JSON.stringify(body));assert.match(body.error,/date|after/i);
 }
 const good=await save({from:'2028-02-29',to:'2028-03-01'});assert.equal(good.status,201,await good.clone().text());
 const views=await (await s.request('/admin/api/dashboard-views',{as:'admin'})).json();assert.deepEqual(views.map(v=>v.filters),[{from:'2028-02-29',to:'2028-03-01'}]);
});
