'use strict';
// QA 30 Nov 2026 (group C), DEF-168: each brand keeps its recent headlines (and scenes) in
// output/creative-ai/brands/<brandId>/campaign-headlines.json. One damaged file (a cut-off write) made loadHistory throw, so
// planning failed for every job of that brand. Writes used a temp file named after the process ID, so two server containers
// (both often pid 1) could write the same temp file and leave a mixed file. Now a damaged history is read as empty (logged),
// the damaged file is kept aside (never deleted), and writes take a cross-process lock and a unique temp file.
// Both brands; never across brands. No paid calls. Failing before the fix.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const mr=require('../../lib/creative-ai/lean/marketing-rules');
const F=require('./lean-provider-fixture-qa-20261130');
async function root(t){const r=await fs.mkdtemp(path.join(os.tmpdir(),'headlines-qa-'));t.after(()=>fs.rm(r,{recursive:true,force:true}));return r;}
const quiet=t=>{const warn=console.warn,seen=[];console.warn=(...a)=>seen.push(a.join(' '));t.after(()=>{console.warn=warn;});return seen;};
for(const brandId of ['brand-duroflex','brand-sleepyhead']){
 test(brandId+': a damaged headline history is read as empty and kept aside when the next plan saves',async t=>{
  const r=await root(t),file=mr.historyFile(r,brandId),warnings=quiet(t);await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file,'{"version":1,"brandId":"'+brandId+'","entries":[{"jobId":"a","head');
  const h=await mr.loadHistory(r,brandId);assert.deepEqual(h.entries,[]);assert.equal(h.brandId,brandId);
  assert(warnings.some(w=>/campaign headline history/i.test(w)),'the damage is logged');
  await mr.recordHeadlines(r,brandId,{jobId:'job-2',unitKey:'u',productKey:'p',headlines:['Fresh line']});
  const after=JSON.parse(await fs.readFile(file,'utf8'));assert.deepEqual(after.entries.map(e=>e.headlines),[['Fresh line']]);
  const kept=(await fs.readdir(path.dirname(file))).filter(n=>/^campaign-headlines\.json\.damaged-/.test(n));
  assert.equal(kept.length,1,'the damaged file is kept aside, never deleted');
  assert.match(await fs.readFile(path.join(path.dirname(file),kept[0]),'utf8'),/"head$/);
 });
 test(brandId+': entries that are not objects are skipped instead of stopping planning',async t=>{
  const r=await root(t),file=mr.historyFile(r,brandId);await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file,JSON.stringify({version:1,brandId,entries:[null,7,{jobId:'x',unitKey:'u',productKey:'p',at:new Date().toISOString(),headlines:['Kept line']}]}));
  const h=await mr.loadHistory(r,brandId);assert.equal(h.entries.length,1);
  assert.deepEqual(mr.recentFor(h,{productKey:'p',jobId:'other',unitKey:'u'}),['Kept line']);
 });
 test(brandId+': planning goes ahead with a damaged history file',async t=>{
  quiet(t);const brand=brandId==='brand-duroflex'?'Duroflex':'Sleepyhead',f=await F.fixture(t,{brand});F.startClock();
  const file=mr.historyFile(f.root,brandId);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'{"version":1,"entr');
  await f.plan();
  assert.equal(f.sent.planning,1);const saved=JSON.parse(await fs.readFile(file,'utf8'));assert.equal(saved.brandId,brandId);assert.equal(saved.entries.length,1);
 });
}
test('a history file of another brand is never used',async t=>{
 const r=await root(t),file=mr.historyFile(r,'brand-duroflex');await fs.mkdir(path.dirname(file),{recursive:true});
 await fs.writeFile(file,JSON.stringify({version:1,brandId:'brand-sleepyhead',entries:[{jobId:'x',unitKey:'u',productKey:'p',at:new Date().toISOString(),headlines:['Other brand']}]}));
 assert.deepEqual((await mr.loadHistory(r,'brand-duroflex')).entries,[]);
});
test('two writers (separate processes) never share a temp file and no entry is lost',async t=>{
 const r=await root(t),brandId='brand-duroflex',script=path.join(r,'writer.js');
 await fs.writeFile(script,"const mr=require("+JSON.stringify(require.resolve('../../lib/creative-ai/lean/marketing-rules'))+");(async()=>{for(let i=0;i<15;i++)await mr.recordHeadlines(process.argv[2],'brand-duroflex',{jobId:process.argv[3]+'-'+i,unitKey:'u',productKey:'p',headlines:['Line '+process.argv[3]+' '+i]});})().catch(e=>{console.error(e);process.exit(1);});");
 const {execFile}=require('node:child_process'),run=tag=>new Promise((ok,no)=>execFile(process.execPath,[script,r,tag],(e,out,err)=>e?no(Error(err||e.message)):ok()));
 await Promise.all([run('a'),run('b'),run('c')]);
 const h=await mr.loadHistory(r,brandId);assert.equal(h.entries.length,45,'every entry from every writer is kept');
 assert.deepEqual((await fs.readdir(path.dirname(mr.historyFile(r,brandId)))).filter(n=>/\.tmp$|\.pending$/.test(n)),[],'no temp file left behind');
});
test('the temp file name is unique per write, not the process ID',()=>{
 const src=require('node:fs').readFileSync(require.resolve('../../lib/creative-ai/lean/marketing-rules'),'utf8');
 assert.doesNotMatch(src,/'\.'\+process\.pid\+'\.tmp'/);
});
