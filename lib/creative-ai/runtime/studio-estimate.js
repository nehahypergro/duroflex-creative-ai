'use strict';
const fs=require('fs/promises'),path=require('path'),{estimate,validFx}=require('../../cost-tracker');
// Careful image checker (user decision, 10 Nov 2026): new jobs check images with gpt-6.1-sol medium. A run checked
// by an earlier checker is scaled up by the measured difference per check (checker trial, 10 Nov 2026: about $0.0448
// per gpt-6.1-sol medium check, $0.0026 per gpt-6-luna medium check): one check per image low, two (a correction's
// re-check) high.
const CHECK_USD={'gpt-6.1-sol':0.0448,'gpt-6-luna':0.0026};
function checkerUplift(job,images){const now=require('./lean-policy').roles['lean-review'].model,then=job.runtimeConfig?.roleModels?.['lean-review']?.model||'gpt-6-luna';if(now===then||CHECK_USD[now]==null||CHECK_USD[then]==null)return null;const d=Math.max(0,CHECK_USD[now]-CHECK_USD[then]);return {low:d*images,high:d*images*2};}
// Fold panels v1 (21 Nov 2026): a folded print face is drawn as one picture per panel, so each extra panel adds one
// image at the average image price of the sample run (no extra check: the joined face is checked once).
// Fold redraw v1 (23 Nov 2026): a folded face's one layout redraw is drawn panel by panel, so the high end also counts
// the extra panels of that redraw (profile.foldRedrawImages); it happens only when the check finds a layout problem.
function foldExtraUsd(profile,receipts,values,n=profile?.foldExtraImages||0){if(!n)return 0;const img=receipts.map((r,i)=>r.kind==='image'?values[i]:null).filter(v=>v!=null);return img.length?n*img.reduce((a,b)=>a+b,0)/img.length:0;}
function foldRedrawUsd(profile,receipts,values){return foldExtraUsd(profile,receipts,values,profile?.foldRedrawImages||0);}
function foldNote(profile){const n=profile?.foldExtraImages||0,r=profile?.foldRedrawImages||0;return n?' (plus '+n+' extra panel picture'+(n===1?'':'s')+' so each fold sits exactly in place'+(r?', and up to '+r+' more if a folded face needs its one redraw':'')+')':'';}
async function estimateBrief(runtime,brandId,profile,options=2){
 const lean=require('./original-delivery').prepare(runtime.root,{}).leanWorkflowVersion===1;
 const unavailable={currency:'INR',status:'unavailable',message:'INR estimate unavailable for this format. Generation is paid; actual usage is recorded after the run.'};
 let fx;try{fx=validFx(JSON.parse(await fs.readFile(path.join(runtime.root,'output/cost-tracking/currency.json'),'utf8')));}catch{return unavailable;}if(!fx||!runtime.store?.list)return unavailable;
 const units=profile.unitCount||profile.carouselSlideCount||1,samples=[];
 // Receipts and placement metadata only: never hydrate ~200 saved jobs' pictures per readiness check (defect #6).
 // QA fixes, 30 Nov 2026 (DEF-098): these are the store's small saved-file records (job-summaries.scanIndex), re-read
 // only when a project's job.json changes and read with readSaved, so a member's own Check brief still counts
 // teammates' runs (27 Nov rule). The one list is shared with the per-image fallback below.
 const jobs=await runtime.store.list({metadataOnly:true});
 for(const job of jobs){
  if(lean?job.intake?.leanWorkflowVersion!==1:job.intake?.composedTextVersion!==1)continue;
  if(job.status!=='finished'||job.intake?.brandId!==brandId||job.results?.filter(r=>r.imageUrl).length!==units*(lean?require('./lean-policy').jobOptions(job).length:options))continue;
  const placements=job.placements||job.selection?.map(s=>s.description)||[];
  if(!placements.some(p=>p.dimensions?.width===profile.width&&p.dimensions?.height===profile.height))continue;
  const allReceipts=job.budget?.receipts||[];if(['image','reasoning'].some(kind=>(job.budget?.[kind+'Calls']||0)>allReceipts.filter(r=>r.kind===kind).length))continue;
  const receipts=allReceipts.filter(r=>Date.parse(r.recordedAt)>=Date.parse(job.createdAt));
  const jobOptions=lean?require('./lean-policy').jobOptions(job):null;
  if(lean){if(jobOptions.some(o=>receipts.filter(r=>r.kind==='image'&&r.model===o.model).length<units))continue;}else if(receipts.filter(r=>r.kind==='image'&&r.model===runtime.config.imageModel).length<units*options)continue;
  // Lean jobs accept the reasoning models they pinned (planner, reviewer, backup), not a fixed list (8 Nov 2026).
  const leanModels=lean?new Set(['gpt-6-astra','gpt-6-luna',job.runtimeConfig?.reasoningModel,...Object.values(job.runtimeConfig?.roleModels||{}).map(m=>m?.model),...Object.values(job.runtimeConfig?.fallbackModels||{}).map(m=>m?.model)].filter(Boolean)):null;
  if(receipts.some(r=>r.kind==='reasoning'&&!(lean?leanModels.has(r.model):r.model===runtime.config.reasoningModel)))continue;
  const unresolved=Object.values(job.budget?.requestStates||{}).some(s=>Date.parse(s.reservedAt)>=Date.parse(job.createdAt)&&!receipts.some(r=>r.kind===s.kind&&r.requestKey===s.key));
  const values=receipts.map(estimate);if(unresolved||values.some(x=>x==null))continue;
  // One design per format (8 Nov 2026): a past two-option lean run is scaled to one option by keeping
  // the shared planning calls and the gpt-image-2 images, dropping the retired model's images and
  // counting half of the per-option review/correction calls. Receipts do not record the option.
  let usd=values.reduce((a,b)=>a+b,0),adjusted=false;
  if(lean&&jobOptions.length>1&&options===1){const primary=jobOptions[0].model,planner=job.runtimeConfig?.roleModels?.['lean-planning']?.model;usd=receipts.reduce((sum,r,i)=>sum+(r.kind==='image'?(r.model===primary?values[i]:0):r.model===planner?values[i]:values[i]/jobOptions.length),0);adjusted=true;}
  const uplift=lean?checkerUplift(job,units*(options===1?1:jobOptions.length)):null,panels=foldExtraUsd(profile,receipts,values),redraw=foldRedrawUsd(profile,receipts,values);
  samples.push({jobId:job.id,inr:(usd+panels+(uplift?.low||0))*fx.usdToInr,inrHigh:(usd+panels+redraw+(uplift?.high||0))*fx.usdToInr,adjustedFromOptions:adjusted?jobOptions.length:undefined,...(uplift?{checkerAdjusted:true}:{})});if(samples.length===5)break;
 }
 if(!samples.length&&lean)return aplusEstimate(runtime,brandId,profile,fx,unavailable,options,jobs);
 if(!samples.length)return {...unavailable,rateDate:fx.rateDate};const low=Math.floor(Math.min(...samples.map(s=>s.inr))),high=Math.max(low,Math.ceil(Math.max(...samples.map(s=>s.inrHigh??s.inr))));
 return {currency:'INR',status:'historical-estimate',low,high,rateDate:fx.rateDate,fxSource:fx.source,usdToInr:fx.usdToInr,samples:samples.map(({inrHigh,...x})=>x),message:`Estimated ₹${low}–₹${high} for ${options===1&&lean?'one design per format':options+' option'+(options===1?'':'s')}, based on ${samples.length} comparable completed run${samples.length===1?'':'s'}${foldNote(profile)}${samples.some(x=>x.adjustedFromOptions)?' (earlier two-option runs scaled to one option)':''}. Includes those runs’ corrections${samples.some(x=>x.checkerAdjusted)?' and the more careful image checker':''}; this run may cost more. FX ${fx.rateDate}; not a quote or confirmed bill.`};
}
// Amazon A+ page (9 Nov 2026): no earlier run has the same 14 (or 6, or 5) sizes, so scale completed
// one-design lean runs of the same brand per image: the run's planning cost (counted twice at the high
// end, because one plan covers the whole page) plus its per-image cost (image, check and correction
// calls) times the page's image count. Same receipt rules as above; unknown usage is never zero.
// Any other format with no comparable run (9 Nov 2026 live run: Facebook Story/Feed, PMax) uses the same
// per-image scaling, labelled "estimated from this brand's other formats", from runs with the same pinned
// image and planning models. Unavailable only when the brand has no completed run at all; never ₹0.
async function aplusEstimate(runtime,brandId,profile,fx,unavailable,attemptOptions=1,listed=null){
 const policy=require('./lean-policy'),units=profile.unitCount||profile.carouselSlideCount||1,images=profile.aplus?profile.aplus.imageCount||profile.unitCount:units*Math.max(1,attemptOptions),samples=[];
 const imageModel=policy.options[0].model,plannerModel=policy.roles['lean-planning'].model;
 for(const job of listed||await runtime.store.list({metadataOnly:true})){
  if(job.intake?.leanWorkflowVersion!==1||job.status!=='finished'||job.intake?.brandId!==brandId)continue;
  const options=policy.jobOptions(job),pages=(job.results||[]).filter(r=>r.imageUrl).length/options.length;if(!Number.isInteger(pages)||pages<1)continue;
  if((options[0].model!==imageModel||(job.runtimeConfig?.roleModels?.['lean-planning']?.model||plannerModel)!==plannerModel))continue;
  const all=job.budget?.receipts||[];if(['image','reasoning'].some(kind=>(job.budget?.[kind+'Calls']||0)>all.filter(r=>r.kind===kind).length))continue;
  const receipts=all.filter(r=>Date.parse(r.recordedAt)>=Date.parse(job.createdAt));
  if(Object.values(job.budget?.requestStates||{}).some(s=>Date.parse(s.reservedAt)>=Date.parse(job.createdAt)&&!receipts.some(r=>r.kind===s.kind&&r.requestKey===s.key)))continue;
  const values=receipts.map(estimate);if(!receipts.length||values.some(v=>v==null))continue;
  const planner=job.runtimeConfig?.roleModels?.['lean-planning']?.model,primary=options[0].model;let planning=0,perOption=0;
  // A direct image check made by the planner's model is a per-image check, not planning (10 Nov 2026).
  receipts.forEach((r,i)=>{if(r.kind==='reasoning'&&r.model===planner&&!r.handoff?.directCheck)planning+=values[i];else if(r.kind==='image')perOption+=r.model===primary?values[i]:0;else perOption+=values[i]/options.length;});
  const perImage=perOption/pages,uplift=checkerUplift(job,images),panels=foldExtraUsd(profile,receipts,values),redraw=foldRedrawUsd(profile,receipts,values);samples.push({jobId:job.id,pages,low:(planning+perImage*images+panels+(uplift?.low||0))*fx.usdToInr,high:(planning*2+perImage*images+panels+redraw+(uplift?.high||0))*fx.usdToInr,checkerAdjusted:!!uplift});if(samples.length===5)break;
 }
 const what=profile.aplus?'This '+profile.aplus.name+' makes '+images+' images in one job.':'This format makes '+images+' image'+(images===1?'':'s')+' in one job.';
 if(!samples.length)return {...unavailable,rateDate:fx.rateDate,imageCount:images,message:'INR estimate unavailable: no completed run of this brand to scale from. '+what+' Generation is paid; actual usage is recorded after the run.'};
 const low=Math.max(1,Math.floor(Math.min(...samples.map(s=>s.low)))),high=Math.max(low,Math.ceil(Math.max(...samples.map(s=>s.high))));
 const runs=`${samples.length} completed run${samples.length===1?'':'s'} of this brand`,tail='Includes those runs’ checks and corrections'+(samples.some(x=>x.checkerAdjusted)?' and the more careful image checker':'')+'; this run may cost more. FX '+fx.rateDate+'; not a quote or confirmed bill.';
 return {currency:'INR',status:'scaled-estimate',low,high,imageCount:images,...(profile.aplus?{}:{basis:'brand-other-formats'}),rateDate:fx.rateDate,fxSource:fx.source,usdToInr:fx.usdToInr,samples:samples.map(s=>({jobId:s.jobId,pages:s.pages})),message:profile.aplus?`Estimated ₹${low}–₹${high} for this ${profile.aplus.name}: ${images} images (one design each) and one plan, scaled per image from ${runs}. ${tail}`:`Estimated ₹${low}–₹${high} for ${images} image${images===1?'':'s'} and one plan${foldNote(profile)}, estimated from this brand’s other formats (no completed run of this exact size yet; scaled per image from ${runs}). ${tail}`};
}
module.exports={estimateBrief,aplusEstimate};
