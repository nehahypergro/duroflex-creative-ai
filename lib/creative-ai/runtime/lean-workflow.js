'use strict';
const fs=require('./artifact-fs'),path=require('node:path'),sharp=require('sharp');
const {fingerprint}=require('../art-director'),policy=require('./lean-policy');
// Main Studio planner, reviewer and corrector (moved out of experiments/ on 8 Nov 2026).
const planning=require('../lean/planning');
const visual=require('../lean/visual-review');
const correction=require('../lean/correction');
const sku=require('../lean/sku-check');
const masked=require('./masked-image');
const hash=masked.hash,uri=bytes=>'data:image/png;base64,'+bytes.toString('base64');
// edgeFillVersion 1 (22 Nov 2026): the record's pin turns the mirror fill into a plain edge-colour fill (exact-canvas.js).
const fitOptions=record=>({...require('./display-banners').fitOptions(record),...(record.edgeFillVersion===1?{plainEnds:true}:{})});
// The edge prompt line (edgeFillVersion 1): tells the model which ends will be filled with plain colour.
const endsLine=record=>{if(record.edgeFillVersion!==1)return '';const w=record.canvas.width,h=record.canvas.height,g=require('./placements').generationSize(w,h);return require('./exact-canvas').endsLine(w,h,g.width,g.height);};
async function read(runtime,id,name){try{return await fs.readJson(path.join(runtime.store.dir(id),name));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function plan(runtime,id,context){
 const {job,intake,budget,phase}=context,units=[],errors=[];
 if(!policy.enabled(intake))throw Error('Lean workflow is not pinned');
 // Catalog check methods decide which placement rules pixels cannot establish.
 const methods=Object.fromEntries((context.treatmentKnowledge?.placements||[]).flatMap(p=>p.rules||[]).filter(r=>r.check?.method).map(r=>[r.id,r.check.method]));
 const existing=await read(runtime,id,'image-queue.json');
 if(existing&&(existing.jobId!==id||existing.brandId!==intake.brandId))throw Error('Saved planning manifest belongs to another project');
 for(const selection of require('./lean-context').groups(job.selection)){
  const key=fingerprint(selection.map(s=>s.id)).slice(0,20);
  try{
   // Completed independent plans are immutable, even when another family needs planning.
   const prior=(existing?.units||[]).filter(u=>selection.some(s=>s.id===u.placementId));
   if(prior.length===selection.length*policy.jobOptions(job).length&&new Set(prior.map(u=>u.route+'|'+u.placementId)).size===prior.length){
    for(const unit of prior){
     if(!/^image-queue-[a-f0-9]{24}\.json$/.test(unit.file))throw Error('Invalid saved planning package path');
     const record=await read(runtime,id,unit.file);
     if(!record||hash(Buffer.from(JSON.stringify(record)))!==unit.hash||record.route!==unit.route||record.placementId!==unit.placementId||record.conceptId!==unit.conceptId)throw Error('Saved planning package changed');
     validateRecord(job,record);
    }
    units.push(...prior);continue;
   }
   // Amazon A+ v1 (9 Nov 2026): the SKU's official technology picture is re-read from the same
   // brand's saved product snapshot and hash-checked; a missing picture never blocks the page.
   const aplus=require('./aplus'),technology=require('./technology-visual'),aplusPage=aplus.enabled(job)&&aplus.isPage(selection),needsPicture=aplusPage&&selection.some(s=>aplus.info(s).role==='technology')||technology.applies(job,intake,selection);let technologyImage=null,technologyImageError=null;
   if(needsPicture&&intake.technologyImage)try{technologyImage=await technology.loadImage(runtime,intake);}catch(e){technologyImageError=e.message;}
   if(technologyImage&&job.runtimeConfig?.planRulesVersion===1){const fact=await technology.readPictureText(runtime,technologyImage);if(fact)technologyImage={...technologyImage,pictureFact:fact};}
   // Creative reference v1 (10 Nov 2026): one reasoning call describes the user's reference picture in words
   // (saved once per job); planning gets only the chosen aspects. The image model never gets the picture.
   let creativeReference=null;
   if(job.runtimeConfig?.creativeReferenceVersion===1&&intake.creativeReference){const cr=require('./creative-reference'),imageData=await cr.load(runtime.root,intake.brandId,intake.creativeReference);
    const reading=await runtime.stage(id,'strategy','marketing-strategist','lean-reference-reading.json',()=>runtime.provider.reason({contextKind:'lean-reference',strictSchema:true,instructions:cr.instructions,input:{use:intake.creativeReference.use},images:[{id:'creative-reference',label:'User reference picture',imageData}],inlineImageInput:true,schema:cr.readingSchema,wire:{schema:cr.schema,decode:r=>r},maxOutputTokens:3000,validate:r=>cr.validateReading(r,intake.creativeReference.use)},budget));
    creativeReference={reading,ref:intake.creativeReference};}
   // Marketing rules v1 (11 Nov 2026): this brand's recent headlines for the same product, read once per planning
   // unit and saved, so a resumed plan sees exactly the same list (brand-scoped file; never another brand's).
   let marketingHistory=null;const marketing=job.runtimeConfig?.marketingRulesVersion===1?require('../lean/marketing-rules'):null,productKey=marketing?marketing.productKey(intake):null;
   if(marketing){marketingHistory=await read(runtime,id,'lean-campaign-headlines-'+key+'.json');
    // No workspace root (some embedded runtimes): no history is read or written; the rules still apply.
    if(!marketingHistory){const history=runtime.root?await marketing.loadHistory(runtime.root,intake.brandId):{entries:[]};marketingHistory={version:marketing.VERSION,brandId:intake.brandId,productKey,recent:marketing.recentFor(history,{productKey,jobId:id,unitKey:key}),...(job.runtimeConfig?.channelCraftVersion===1?{look:require('../lean/channel-craft').recentLook(history,{productKey,jobId:id,unitKey:key})}:{}),...(varietyOn(job)?{variety:require('../lean/variety').recent(history,{jobId:id,unitKey:key})}:{}),at:new Date().toISOString()};await runtime.store.save(id,'lean-campaign-headlines-'+key+'.json',marketingHistory);}
    if(marketingHistory.brandId!==intake.brandId)throw Error('Saved campaign headlines belong to another brand');}
   const packetContext={...(needsPicture?{...context,technologyImage}:context),...(creativeReference?{creativeReference}:{}),...(marketingHistory?{marketingHistory}:{})};
   // Client creative direction v1 (25 Nov 2026): before planning, one small reading of the official photos works out the
   // website rooms' style and studio look and marks the clearest texture patch (saved once per job, cached per product).
   let spaceReading=null;if(job.runtimeConfig?.creativeDirectionVersion===1&&job.creativeDirection)spaceReading=await productSpace(runtime,id,job,require('./lean-context').packet(packetContext,selection),budget);
   const packet=require('./lean-context').packet({...packetContext,...(spaceReading?{spaceReading}:{})},selection);
   const saved=await read(runtime,id,'lean-input-'+key+'.json');
   if(saved&&fingerprint(saved)!==fingerprint(packet.input))throw Error('Saved lean planning context changed; original retained');
   await runtime.store.save(id,'lean-input-'+key+'.json',packet.input);
   // Review checklist v1 (10 Nov 2026): the product fingerprint is read alongside planning (saved once per brand and
   // product photo set). A failed reading never blocks the plan; the job keeps the earlier checks for that product.
   const checklistOn=job.runtimeConfig?.reviewChecklistVersion===1,fingerprintTask=checklistOn?productFingerprint(runtime,id,job,packet,budget).catch(e=>({error:e.message})):null;
   // Decisions the planner wrote for its input notes (not rules) are dropped by validatePlan and listed on the record (22 Nov 2026).
   let droppedDecisions=[];
   const output=await runtime.stage(id,'strategy','marketing-strategist','lean-plan-'+key+'.json',()=>runtime.provider.reason({contextKind:'lean-planning',callPages:selection.length,strictSchema:true,instructions:planning.instructions+'\n'+require('./format-intent').principle,input:packet.input,images:[...packet.productRefs.map(a=>({id:a.assetId,label:'Exact selected SKU reference; appearance only',imageData:a.imageData})),...(packet.technologyRef?[{id:packet.technologyRef.assetId,label:'Official technology picture from the exact SKU page; evidence for the technology panel only',imageData:packet.technologyRef.imageData}]:[]),...(packet.constructionRef?[{id:packet.constructionRef.assetId,label:'Official construction picture: '+require('../lean/sku-evidence').LABEL,imageData:packet.constructionRef.imageData}]:[])],schema:planning.schemaFor(packet.input),maxOutputTokens:Math.min(30000,10000+selection.length*2500),validate:o=>{const before=(o?.guidanceDecisions||[]).map(d=>d.id);planning.validatePlan(o,packet.input);const kept=new Set(o.guidanceDecisions.map(d=>d.id));droppedDecisions=[...new Set(before.filter(i=>!kept.has(i)))];}},budget)).catch(async e=>{if(fingerprintTask)await fingerprintTask;throw e;});
   let productFp=null;if(fingerprintTask){const fp=await fingerprintTask;if(fp&&!fp.error)productFp=fp;else if(fp?.error)await runtime.store.save(id,'lean-product-fingerprint-error.json',{error:fp.error,at:new Date().toISOString()});}
   planning.validatePlan(output,packet.input);
   const checklist=require('../lean/checklist');
   // A+ v1: banned or unsupplied wording is removed deterministically (recorded), never sent to images.
   const cleaned=packet.input.aplus?aplus.clean(output,packet.input):packet.input.displayBanners?require('./display-banners').clean(output,packet.input):{plan:output,removed:[]},finalPlan=cleaned.plan;
   // Validate EVERY page before admitting any image from this set.
   const records=[];
   for(const page of finalPlan.pages){const s=selection.find(s=>s.id===page.id),logo=packet.input.requirements.pages.find(p=>p.id===page.id).logo;
    const technologyAttachment=packet.technologyRef&&technology.pageGetsImage(packet.input,page)?[packet.technologyRef]:[];
    const prompt=planning.imagePrompt(finalPlan,packet.input,page)+(productFp?checklist.promptLine(productFp,{room:!packet.input.creativeDirection}):''),attachments=[...packet.productRefs,...(logo.treatment==='omit'?[]:[packet.logo]),...technologyAttachment,...(packet.constructionRef?[packet.constructionRef]:[])];
    // skuCheckVersion 1 (9 Nov 2026): bind up to three distinct exact-SKU angles (+logo) for the stricter check.
    const skuCheck=job.runtimeConfig?.skuCheckVersion===1?sku.plan(attachments,packet.input.productConstruction?{angles:require('../lean/sku-evidence').VIEWS}:{}):null;
    // labelCheckVersion 1 (9 Nov 2026): locate the genuine label in exact product angle 1 once, here,
    // with the local text reader (no paid call); review crops the saved box deterministically.
    if(skuCheck&&job.runtimeConfig?.labelCheckVersion===sku.LABEL_VERSION)skuCheck.label=await sku.locateLabel(attachments,skuCheck,{ocr:runtime.labelOcr,resolve:v=>require('./reference-storage').hydrate(v,{file:path.join(runtime.store.dir(id),'job.json')})});
    // layoutCheckVersion 1 (9 Nov 2026): planned positions are advisory; only real layout defects block.
    const layoutCheck=job.runtimeConfig?.layoutCheckVersion===visual.LAYOUT_VERSION;
    const realismCheck=job.runtimeConfig?.realismCheckVersion===visual.REALISM_VERSION;
    // shadowCheckVersion 1 (22 Nov 2026): shadows must follow their object's shape (check wording and image brief).
    const shadowCheck=realismCheck&&job.runtimeConfig?.shadowCheckVersion===visual.SHADOW_VERSION;
    // reviewCheckVersion 1 (9 Nov 2026): the reply schema lists the exact requirement IDs (visual-review.js).
    const checkIds=job.runtimeConfig?.reviewCheckVersion===visual.CHECK_VERSION;
    // setRuleCheckVersion 1 (18 Nov 2026): whole-gallery product-page rules are not judged on each picture (visual-review.js).
    const setRules=job.runtimeConfig?.setRuleCheckVersion===visual.SET_RULE_VERSION;
    // Client creative direction v1 (25 Nov 2026): the texture close-up goes after the label close-up (when there is one).
    const texture=packet.input.creativeDirection&&spaceReading?.texture?require('../lean/creative-direction').textureFor(spaceReading.texture,attachments):null;
    for(const option of policy.jobOptions(job)){const labelGen=sku.labelGenerationApplies(job,skuCheck),textureLine=n=>texture?require('../lean/creative-direction').texturePromptLine(n+(labelGen?1:0),texture):'',foldLogo=foldLogoFor(job,s,page,packet,attachments,{plan:finalPlan,productFp,textureLine,labelLine:n=>labelGen?sku.labelPromptLine(n,job.runtimeConfig?.planRulesVersion===1?skuCheck.label:null):'',shadow:shadowCheck?visual.SHADOW_PROMPT:''}),reviewContract=visual.contract(packet.input,finalPlan,s.id,{conformance:policy.conformanceVersion,methods,...(skuCheck?{skuCheck}:{}),...(realismCheck?{realism:true}:{}),...(shadowCheck?{shadows:true}:{}),...(packet.input.productScale?{scale:packet.input.productScale}:{}),...(packet.input.productConstruction?{construction:packet.input.productConstruction}:{}),...(layoutCheck?{layoutCheck}:{}),...(checklistOn?{checklist:{fingerprint:productFp}}:{}),...(job.runtimeConfig?.warrantyCheckVersion===1&&packet.input.marketing?.plainWarranty?{plainWarranty:true}:{}),...(setRules?{setRules:true}:{}),...(packet.input.creativeDirection?{direction:true}:{})});const record={leanWorkflowVersion:1,leanConformanceVersion:policy.conformanceVersion,...(packet.input.marketing?{marketingRulesVersion:packet.input.marketing.version}:{}),...(skuCheck?{skuCheckVersion:sku.VERSION,skuCheck}:{}),assignmentId:id,brandId:intake.brandId,conceptId:require('../creative-director').conceptIdFor({assignmentId:id},option.route),route:option.route,placementId:s.id,canvas:s.description.dimensions,option,input:packet.input,plan:finalPlan,prompt:(labelGen?prompt+sku.labelPromptLine(attachments.length+1,job.runtimeConfig?.planRulesVersion===1?skuCheck.label:null):prompt)+textureLine(attachments.length+1)+(shadowCheck?visual.SHADOW_PROMPT:''),...(texture?{textureCloseUp:texture}:{}),...(shadowCheck?{shadowCheckVersion:visual.SHADOW_VERSION}:{}),...(packet.input.productScale?{scaleCheckVersion:packet.input.productScale.version}:{}),...(packet.input.productConstruction?{skuEvidenceVersion:packet.input.productConstruction.version}:{}),...(droppedDecisions.length?{droppedDecisions}:{}),...(foldLogo?{foldLogo}:{}),...(job.runtimeConfig?.edgeFillVersion===1?{edgeFillVersion:1}:{}),...(job.runtimeConfig?.productFrameVersion===1?{productFrameVersion:1}:{}),...(job.runtimeConfig?.layerStackVersion===1&&packet.input.layerStack?{layerStackVersion:1}:{}),...(labelGen?{labelGenerationVersion:sku.LABEL_GENERATION_VERSION}:{}),attachments,reviewContract,notVisuallyVerifiable:visual.notVisuallyVerifiable(packet.input,s.id,methods,{setRules}),...(setRules?{setRuleCheckVersion:visual.SET_RULE_VERSION}:{}),reviewInstructions:(skuCheck?visual.skuInstructions:visual.mainInstructions)+(layoutCheck?visual.layoutInstructions:'')+(checklistOn?checklist.instructions+(job.runtimeConfig?.featureEvidenceVersion===1?checklist.PHOTOS_WIN:''):''),...(checklistOn?{reviewChecklistVersion:checklist.VERSION,...(job.runtimeConfig?.typefaceNoteVersion===1?{typefaceNoteVersion:1}:{}),...(job.runtimeConfig?.labelRepairVersion===1?{labelRepairVersion:1}:{}),...(job.runtimeConfig?.productNameProtectionVersion===1?{productNameProtectionVersion:1}:{}),...(productFp?{productFingerprint:{version:productFp.version,key:productFp.key,features:productFp.features,labelWords:productFp.labelWords,...(productFp.photoBackdrop?{photoBackdrop:productFp.photoBackdrop}:{})}}:{})}:{}),...(layoutCheck?{layoutCheckVersion:visual.LAYOUT_VERSION}:{}),...(realismCheck?{realismCheckVersion:visual.REALISM_VERSION}:{}),...(checkIds?{reviewCheckVersion:visual.CHECK_VERSION}:{}),reviewSchema:checkIds?visual.schemaFor(reviewContract.requirements):visual.schema,contextBinding:packet.binding};record.packageHash=fingerprint(record);records.push(record);}
   }
   for(const record of records)units.push(await require('./stage-handoff').saveUnit(runtime,id,record));
   // Variety memory v1 (25 Nov 2026): the scenes this plan used join the brand's history, so the brand's next design differs.
   // A history that cannot be saved never stops a finished plan (DEF-168); the next plan simply sees fewer recent headlines.
   if(marketing&&runtime.root)await marketing.recordHeadlines(runtime.root,intake.brandId,{jobId:id,unitKey:key,productKey,headlines:marketing.headlines(finalPlan),...(packet.input.channelCraft?{palette:require('../lean/channel-craft').planPalette(finalPlan),people:require('../lean/channel-craft').showsPeople(finalPlan)}:{}),...(packet.input.creativeDirection?.variety?{scenes:require('../lean/variety').record(finalPlan)}:{})}).catch(e=>console.warn('Campaign headline history could not be saved for '+intake.brandId+': '+(e.code||'error')));
   // Google Display banners v1 (9 Nov 2026): set notes (strip sizes, removed wording) on the job.
   if(packet.input.displayBanners){const banners=require('./display-banners'),b=packet.input.displayBanners,notes=banners.notes(finalPlan,packet.input,cleaned.removed);await runtime.store.save(id,'lean-display-banners-'+key+'.json',{version:banners.VERSION,removed:cleaned.removed,notes});await runtime.store.update(id,j=>{j.displayBanners={version:banners.VERSION,name:b.name,imageCount:b.imageCount,sizes:b.pages.map(p=>({placementId:p.id,width:p.width,height:p.height,name:p.name,mode:p.mode})),removed:cleaned.removed.length,notes};return j;});}
   if(packet.input.aplus){const notes=aplus.notes(finalPlan,packet.input,cleaned.removed);await runtime.store.save(id,'lean-aplus-'+key+'.json',{version:aplus.VERSION,removed:cleaned.removed,notes,technology:packet.input.aplus.technology,...(technologyImageError?{technologyPictureError:technologyImageError}:{})});await runtime.store.update(id,j=>{j.aplus={version:aplus.VERSION,type:packet.input.aplus.type,name:packet.input.aplus.name,imageCount:packet.input.aplus.imageCount,technology:packet.input.aplus.technology.status,removed:cleaned.removed.length,notes};return j;});}
   if(packet.input.technologyVisual){const t=packet.input.technologyVisual;await runtime.store.update(id,j=>{j.technologyVisual={version:t.version,status:t.status,factIds:t.factIds,pages:finalPlan.pages.filter(page=>technology.pageGetsImage(packet.input,page)).map(page=>page.id),notes:t.notes,...(technologyImageError?{pictureError:technologyImageError}:{})};return j;});}
  }catch(e){errors.push({placementIds:selection.map(s=>s.id),error:e.message,code:e.code||null});await runtime.store.save(id,'lean-planning-error-'+key+'.json',{error:e.message,code:e.code||null,at:new Date().toISOString()});}
 }
 // DEF-279 (QA 30 Nov 2026): when every plan stopped because the AI service was slow, that plain sentence is the job's error.
 if(!units.length&&errors.length&&errors.every(e=>e.code==='AI_SERVICE_SLOW'))throw Object.assign(Error(errors[0].error),{code:'AI_SERVICE_SLOW'});
 if(!units.length)throw Error('Planning could not prepare artwork: '+errors.map(e=>e.error).join('; '));
 await require('./stage-handoff').publish(runtime,id,units,job.selection.length*policy.jobOptions(job).length,errors);
 // Direct/manual callers retain the same staged dispatch as the normal queues.
 if(phase!=='planning')runtime.schedule(id);
}
// Fold logo v1 (Neha, 23 Nov 2026): on a folded face only the panel the planner named (logoPanel) gets the logo picture.
// The other panels get their own brief, written here so the saved record binds it: it says there is no logo on that
// panel and numbers the attached pictures without the logo picture (label close-up and shadow lines as usual).
function foldLogoFor(job,s,page,packet,attachments,{plan,productFp,labelLine,textureLine=()=>'',shadow}){
 if(job.runtimeConfig?.foldLogoVersion!==1||job.runtimeConfig?.foldPanelVersion!==1||!packet.logo||!Number.isInteger(page.logoPanel)||!attachments.some(a=>a.assetId===packet.logo.assetId))return null;
 const fp=require('./fold-panels'),d=s.description;if(!fp.layout(d?.print,d?.dimensions?.width,d?.dimensions?.height))return null;
 const panel=page.logoPanel-1,role=fp.roleOf(d.print,d.printSet?.index||1,panel),others=fp.withoutLogo(attachments,{logoAssetId:packet.logo.assetId});
 const brief=planning.imagePrompt(plan,packet.input,page,{noLogo:role})+(productFp?require('../lean/checklist').promptLine(productFp,{room:!packet.input.creativeDirection}):'');
 return {version:fp.LOGO_VERSION,panel,role,logoAssetId:packet.logo.assetId,prompt:brief+labelLine(others.length+1)+textureLine(others.length+1)+shadow};
}
function validateRecord(job,record){
 const {packageHash,...body}=record;
 if(!policy.enabled(job.intake)||record.leanWorkflowVersion!==1||record.assignmentId!==job.id||record.brandId!==job.intake.brandId||fingerprint(body)!==packageHash)throw Error('Lean image package binding changed');
 if(!policy.jobOptions(job).some(o=>JSON.stringify(o)===JSON.stringify(record.option)&&o.route===record.route)||record.conceptId!==require('../creative-director').conceptIdFor({assignmentId:job.id},record.route)||!job.selection.some(s=>s.id===record.placementId))throw Error('Lean option is outside this job');
 // The queue manifest and package hash bind the already validated plan and exact prompt.
 // Resume must not reinterpret these through a newer planner or serializer.
 if(!record.plan?.pages?.some(p=>p.id===record.placementId)||typeof record.prompt!=='string'||!record.prompt.trim())throw Error('Saved lean execution contract is incomplete');
}
// Pictures that go after the saved attachments in every drawing request: the label close-up (labelGenerationVersion 1)
// and the texture close-up (client creative direction v1, 25 Nov 2026), in that order, as the brief numbers them.
async function extras(record){return [await sku.generationLabel(record),await require('../lean/creative-direction').generationTexture(record)].filter(Boolean);}
// Client creative direction v1 (25 Nov 2026): the official photos' room style, studio look and texture patch, read once
// per brand + product + photo set (cached in the brand's product-spaces folder) and saved on the job, so a resumed plan
// sees the same reading. A failed reading never blocks the plan; the job continues without it and says so.
async function productSpace(runtime,id,job,packet,budget){
 const cd=require('../lean/creative-direction'),file='lean-product-space.json',brandId=job.intake.brandId,product=packet.input.product;
 const saved=await read(runtime,id,file);if(saved){if(saved.brandId!==brandId)throw Error('Saved product space reading belongs to another brand');return saved.failed?null:saved;}
 const hydrateRef=async r=>({assetId:r.assetId,imageData:typeof r.imageData==='string'?r.imageData:await require('./reference-storage').hydrate(r.imageData,{file:path.join(runtime.store.dir(id),'job.json')})});
 const views=[];for(const r of packet.productRefs)views.push(await hydrateRef(r));
 if(!views.length){await runtime.store.save(id,file,{version:cd.READING_VERSION,brandId,failed:true,error:'No exact product photo is attached.',at:new Date().toISOString()});return null;}
 const others=[];for(const r of (packet.galleryRefs||[]).filter(g=>!views.some(v=>v.assetId===g.assetId)))others.push(await hydrateRef(r));
 const photos=[...views,...others].slice(0,8),cl=require('../lean/checklist'),hashes=photos.map(p=>cl.photoHash(p.imageData)),key=cd.readingKey(brandId,product.id,product.variant?.id,hashes);
 const cached=runtime.root?await cd.loadReading(runtime.root,brandId,key):null;
 if(cached){const value={...cached,reused:true,reusedFrom:cached.jobId};await runtime.store.save(id,file,value);return value;}
 try{
  const reading=await runtime.stage(id,'strategy','marketing-strategist','lean-product-space-reading.json',()=>runtime.provider.reason({contextKind:'lean-fingerprint',strictSchema:true,instructions:cd.readingInstructions(views.length,photos.length),input:{product:product.name,variant:product.variant?.name||null},images:photos.map((p,i)=>({id:p.assetId,label:i<views.length?'Exact product view '+(i+1)+' of '+views.length+' (the selected SKU)':'Other official photo of the same product ('+(i+1)+')',imageData:p.imageData})),schema:cd.readingSchema,maxOutputTokens:3000,validate:v=>cd.validateReading(v,views.length)},budget));
  const value={version:cd.READING_VERSION,key,brandId,productId:product.id||null,variantId:product.variant?.id||null,photoHashes:hashes,room:reading.room,limbo:reading.limbo,texture:await cd.textureBox(reading,views),jobId:id,createdAt:new Date().toISOString()};
  if(runtime.root)await cd.saveReading(runtime.root,brandId,value);await runtime.store.save(id,file,value);return value;
 }catch(e){await runtime.store.save(id,file,{version:cd.READING_VERSION,brandId,failed:true,error:String(e.message).slice(0,400),at:new Date().toISOString()});return null;}
}
// Review checklist v1 (fix 1): the exact SKU's must-have visible features, read once per brand + product + photo set.
async function productFingerprint(runtime,id,job,packet,budget){
 const cl=require('../lean/checklist'),product=packet.input.product,brandId=job.intake.brandId;
 const refs=[];for(const r of packet.productRefs.slice(0,packet.input.productConstruction?require('../lean/sku-evidence').VIEWS:3)){let imageData=r.imageData;if(typeof imageData!=='string')imageData=await require('./reference-storage').hydrate(imageData,{file:path.join(runtime.store.dir(id),'job.json')});refs.push({assetId:r.assetId,imageData});}
 if(!refs.length)return null;
 const hashes=refs.map(r=>cl.photoHash(r.imageData)),key=cl.cacheKey(brandId,product.id,product.variant?.id,hashes),file='lean-product-fingerprint.json';
 const saved=await read(runtime,id,file);if(saved?.key===key)return saved;
 const cached=await cl.loadCached(runtime.root,brandId,key);
 if(cached){const value={...cached,reused:true,reusedFrom:cached.jobId};await runtime.store.save(id,file,value);return value;}
 const reading=await runtime.stage(id,'strategy','marketing-strategist','lean-product-fingerprint-reading.json',()=>runtime.provider.reason({contextKind:'lean-fingerprint',strictSchema:true,instructions:cl.fingerprintInstructions,input:{product:product.name,variant:product.variant?.name||null},images:refs.map((r,i)=>({id:r.assetId,label:'Exact product photo '+(i+1)+' of '+refs.length+' (the selected SKU)',imageData:r.imageData})),schema:cl.fingerprintSchema,maxOutputTokens:4000,validate:cl.validateFingerprint},budget));
 const value={version:cl.FINGERPRINT_VERSION,key,brandId,productId:product.id||null,variantId:product.variant?.id||null,photoHashes:hashes,features:reading.features,labelWords:String(reading.labelWords||'').trim(),photoBackdrop:String(reading.photoBackdrop||'').trim(),jobId:id,createdAt:new Date().toISOString()};
 await cl.saveCached(runtime.root,brandId,value);await runtime.store.save(id,file,value);return value;
}
// Local text reader rows for a finished artwork (no paid call). QA 30 Nov 2026: rows are shape-checked (DEF-280) and the
// answer says whether the reader ran at all (DEF-054: the hosted Linux Studio has none); a reader that throws is unavailable.
async function artworkRows(runtime,image){
 const nfs=require('node:fs/promises'),dir=await nfs.mkdtemp(path.join(require('node:os').tmpdir(),'checklist-')),file=path.join(dir,'artwork.png');
 try{await sharp(image).png().toFile(file);let r;try{r=await (runtime.checklistOcr||require('./review').ocr)(file);}catch{return {available:false,reason:'text-reader-failed',rows:[]};}
  return r?.status==='measured'?{available:true,reason:null,rows:require('./review').cleanRows(r.rows)}:{available:false,reason:r?.reason==='text-reader-failed'?'text-reader-failed':'no-text-reader',rows:[]};}
 finally{await nfs.rm(dir,{recursive:true,force:true});}
}
// Text reader record v1 (QA 30 Nov 2026, DEF-054): which measured text checks could not run because there was no reader.
// Saved on every new lean review as visualReview.textReader = {available, reason, skipped}. Jobs pinning textReaderVersion 1
// also list each skipped check as unable_to_verify, so a design checked without a reader is never shown as fully checked.
const TEXT_READER_VERSION=1;
function textReaderSkipped(record,{cl,mk,page,zone}){
 const copy=(page?.copy||[]).length>0,out=[];
 if(cl&&copy&&record.input?.checklist?.minTextPx?.[record.placementId])out.push('text-size');
 if(mk&&copy)out.push('copy-spelling');
 if(mk&&zone)out.push(require('../lean/marketing-rules').STORY_ID);
 if(cl&&record.productFingerprint?.labelWords)out.push('label-closeup');
 return out;
}
const NOT_MEASURED={'text-size':'Text size for the viewing size','copy-spelling':'Spelling of the planned words','story-safe-zone':'Story safe zone'};
async function inspect(runtime,id,record,image,filename,budget,{original,decision,recheck}={}){
 const contract=structuredClone(record.reviewContract||visual.contract(record.input,record.plan,record.placementId));
 // Re-run check v1 (9 Nov 2026): the user's explicit click gives a fresh request identity, exactly one request.
 if(recheck)contract.recheck={number:recheck.number,note:'A fresh check of the same saved artwork; an earlier check of it did not finish.'};
 let images=[{id:'final-artwork',label:'Finished artwork to inspect',imageData:uri(image)},...record.attachments.map(a=>({id:a.assetId,label:a.roles.join(', ')+' reference',imageData:a.imageData}))];
 if(original){contract.requirements.push({id:'correction-integrity',name:'Correction integrity',expected:'Resolve the named defects without new copy errors, seams, smears, damaged product details or other blocking side effects. Compare against the original.'});contract.correction=decision;images.push({id:'original-artwork',label:'Before correction; compare for side effects only',imageData:uri(original)});}
 // SKU check v1 records: hash-checked, shrunk pictures under a size cap, checked before any paid request.
 let sent=null;if(sku.enabled(record)){sent=await sku.reviewImages(record,{artwork:image,original});images=sent.images;}
 // Review checklist v1 records: one local text reading of the artwork gives the label close-up (fix 5) and the
 // text-size measurement (fix 8). Neither is a paid call.
 const cl=record.reviewChecklistVersion===1?require('../lean/checklist'):null,mk=record.marketingRulesVersion===1?require('../lean/marketing-rules'):null;let rows=null,meta=null,reader=null;
 if(cl||mk){meta=await sharp(image).metadata();reader=await artworkRows(runtime,image);rows=reader.rows;}
 if(cl){
  const area=record.productFingerprint?.labelWords?cl.labelArea(rows,record.productFingerprint.labelWords,{width:meta.width,height:meta.height,copy:record.plan.pages.find(p=>p.id===record.placementId)?.copy||[]}):null;
  if(area){const crop=await sharp(image).extract(area).resize({width:Math.min(1024,Math.max(256,area.width*4)),kernel:'lanczos3'}).png().toBuffer();images=[...images,{id:'artwork-label-closeup',label:'Artwork label close-up: the label area of the finished artwork, enlarged for reading its words',imageData:uri(crop)}];}}
 // reviewCheckVersion 1 records: the schema is rebuilt from THIS contract (a candidate review adds correction-integrity).
 const schema=record.reviewCheckVersion===visual.CHECK_VERSION?visual.schemaFor(contract.requirements):record.reviewSchema||visual.schema;
 // A reply still missing (or repeating) requirement IDs after bounded recovery keeps its returned
 // checks; each missing one is saved as unable_to_verify ("reviewer did not return this check"),
 // never as passed, instead of failing the page. Request identities are unchanged.
 const output=await runtime.stage(id,'review','creative-reviewer',filename,async()=>{try{return await runtime.provider.reason({contextKind:'lean-review',strictSchema:true,instructions:record.reviewInstructions||visual.instructions,input:contract,images,schema,maxOutputTokens:16000,...(recheck?{maxProviderRequests:1,directCheck:true}:{}),...(require('../lean/sku-evidence').imageLimit(record)?{imageLimit:require('../lean/sku-evidence').imageLimit(record)}:{}),validate:o=>visual.validateReport(o,contract.requirements)},budget);}catch(e){const partial=visual.omittedReply(e);if(partial)return visual.completeOmitted(partial,contract.requirements);throw e;}},{scope:{conceptId:record.conceptId,route:record.route,placementId:record.placementId}});
 // Layout check v1 records: approximate-position notes are advisory (no_mismatch) and listed separately.
 const layout=record.layoutCheckVersion===visual.LAYOUT_VERSION,fontNotes=record.typefaceNoteVersion===visual.TYPEFACE_NOTE_VERSION,laid=layout?visual.applyLayoutAdvisories(output):output,report=visual.validateReport(fontNotes?visual.applyTypefaceNotes(laid):laid,contract.requirements);if(layout)report.advisories=visual.advisories(report);if(fontNotes){const notes=visual.typefaceNotes(report);if(notes.length)report.typefaceNotes=notes;}
 let requirements=contract.requirements;
 // Measured checks (local text reader, no paid call) join the report and decide "Ready" like any other check.
 const addMeasured=(measured,expected)=>{if(!measured)return;const req={id:measured.id,name:measured.name,expected};requirements=[...requirements,req];const checks=[...report.checks,{...req,...measured}],counts={no_mismatch:0,clear_mismatch:0,unable_to_verify:0};for(const c of checks)counts[c.result]++;Object.assign(report,{checks,counts,conclusion:counts.clear_mismatch?'clear_mismatch':counts.unable_to_verify?'unable_to_verify':'no_mismatch'});};
 const page=cl||mk?record.plan?.pages?.find(p=>p.id===record.placementId):null;
 if(cl)addMeasured(cl.textSizeCheck(rows,{copy:page?.copy||[],min:record.input.checklist?.minTextPx?.[record.placementId],width:meta.width,height:meta.height}),'Planned words at least the minimum size for this format\'s viewing size (measured by the local text reader).');
 // Marketing rules v1 (11 Nov 2026): the planned words are spelt as planned; story text and logo stay clear of the app's bars.
 if(mk){addMeasured(mk.spellingCheck(rows,{copy:page?.copy||[],height:meta.height}),'Every planned word is spelt exactly as planned (measured by the local text reader).');
  const zone=record.input.marketing?.storyPages?.[record.placementId];if(zone)addMeasured(mk.storyZoneCheck(rows,{copy:page?.copy||[],brandName:record.input.brand?.name||'',zone:{...zone,height:meta.height}}),'Words, logo and button stay out of the top 14% and bottom 20% of the story (measured by the local text reader).');}
 let textReader=null;
 if(reader){const skipped=reader.available?[]:textReaderSkipped(record,{cl,mk,page,zone:record.input?.marketing?.storyPages?.[record.placementId]});textReader={available:reader.available,reason:reader.available?null:reader.reason,skipped};
  if(skipped.length&&(await runtime.store.read(id,{hydrate:false})).runtimeConfig?.textReaderVersion===TEXT_READER_VERSION)for(const sid of skipped)if(NOT_MEASURED[sid])addMeasured({id:sid,name:NOT_MEASURED[sid],result:'unable_to_verify',evidence:'Not measured: this server has no local text reader, so this check could not run.',location:'Planned text',measured:'not-measured'},'Measured by the local text reader (not available on this server).');}
 return {status:'completed',report,requirements,...(textReader?{textReader}:{}),...(sent?{skuCheck:{version:sku.VERSION,productAngles:record.skuCheck.productAngles,...(record.skuCheck.note?{note:record.skuCheck.note}:{})},reviewImages:sent.manifest}:{})};
}
async function saveImage(runtime,id,name,bytes,scope){
 const meta=await sharp(bytes).metadata();if(!['png','jpeg','webp'].includes(meta.format))throw Error('Unsupported generated image');
 // Store a lossless PNG checkpoint for stable masked correction and previews.
 const png=meta.format==='png'?bytes:await sharp(bytes).png().toBuffer();
 await runtime.artifact(id,name,'image',png,scope);return {filename:name,sha256:hash(png),width:meta.width,height:meta.height};
}
async function imageBytes(runtime,id,item){const bytes=await fs.readFile(path.join(runtime.store.dir(id),item.filename));if(hash(bytes)!==item.sha256)throw Error('Saved artwork changed; automatic promotion stopped');return bytes;}
async function publishResult(runtime,id,record,state){
 const selected=state.selected==='candidate'?state.candidate:state.original;if(!selected)return;
 const report=state.selected==='candidate'?state.candidateReview:state.review,conclusion=report?.report?.conclusion,v1=policy.conformance(record),failure=state.correctionFailure;
 // Conformance v1: no remaining concrete mismatch is deliverable (ready); only an
 // all-pass review is qualityVerified. Unpinned records keep the all-pass contract.
 const result={conceptId:record.conceptId,route:record.route,placementId:record.placementId,imageUrl:'/creative-ai/api/jobs/'+id+'/files/'+selected.filename,width:selected.width,height:selected.height,sha256:selected.sha256,originalArtwork:true,editable:false,status:'available',ready:v1?report?.status==='completed'&&['no_mismatch','unable_to_verify'].includes(conclusion):conclusion==='no_mismatch',qualityVerified:conclusion==='no_mismatch',imageModel:record.option.model,leanWorkflowVersion:1,...(v1?{leanConformanceVersion:policy.conformanceVersion}:{}),visualReview:{status:report?.status||state.status,conclusion:conclusion||null,...(Array.isArray(report?.report?.checks)?{checks:report.report.checks.map(c=>({id:c.id,name:c.name,result:c.result,...(c.result==='clear_mismatch'?{evidence:String(c.evidence||'').slice(0,240)}:{})}))}:{}),...(report?.report?.advisories?.length?{advisories:report.report.advisories}:{}),...(report?.report?.typefaceNotes?.length?{typefaceNotes:report.report.typefaceNotes}:{}),...(report?.textReader?{textReader:report.textReader}:{}),...(v1?{unverified:(report?.report?.checks||[]).filter(c=>c.result==='unable_to_verify').map(c=>c.id),notVisuallyVerifiable:(record.notVisuallyVerifiable||[]).map(r=>r.id)}:{})},correction:state.decision||failure||state.correctionScope?.note?{action:state.decision?.action||null,selected:state.selected==='candidate',...(failure?{error:failure.message,stage:failure.stage}:{}),...(state.correctionScope?.note?{...(state.correctionScope.skipped?{skipped:state.correctionScope.skipped}:{}),notCorrected:state.decision?.reason==='layout'&&state.selected==='candidate'?[]:state.correctionScope.skipped&&state.correctionScope.skipped!=='layout-only'?[...state.correctionScope.layout,...state.correctionScope.fixable]:state.correctionScope.layout||[],note:state.correctionScope.note}:{})}:null};
 await runtime.store.update(id,j=>{j.results=j.results.filter(r=>r.route!==record.route||r.placementId!==record.placementId);j.results.push(result);return j;});return result;
}
// Below the provider's 28,000-character compaction threshold, leaving room for the
// brand boundary prefix under its 32,000-character hard limit (conformance v1 only).
const CORRECTION_PROMPT_LIMIT=28000;
// A failed unit task is closed in the activity ledger; resume records a new version.
async function unitTask(runtime,id,base){
 const view=runtime.activity?await runtime.activity.project(id):null;if(!view)return base;
 const previous=Object.values(view.tasks).filter(t=>t.taskId===base||t.taskId.startsWith(base+'-resume-')),running=previous.find(t=>t.status==='running');
 return running?running.taskId:previous.some(t=>t.status==='failed')?base+'-resume-'+previous.length:base;
}
// Contract exhaustion repeats on resume; a transport interruption may not.
const deterministic=new Set(['REASONING_CONTRACT_INVALID','INVALID_AGENT_JSON','REASONING_OUTPUT_LIMIT','REASONING_RESPONSE_INCOMPLETE','REVIEW_PAYLOAD_TOO_LARGE','REVIEW_IMAGE_CHANGED','REVIEW_IMAGE_INVALID']);
// The single correction is optional. Any failure keeps the original selected and is
// recorded on the unit, except an interrupted check of an already saved (paid)
// candidate, which stays resumable without buying another image.
async function correct(runtime,id,record,state,{findings,original,key,scope,budget,save,align=false,targeted=null}){
 // Review checklist v1 (fix 5): a garbled label is repainted with the official label close-up as its guide.
 const labelOn=record.labelRepairVersion===correction.LABEL_REPAIR_VERSION;
 // labelRepairVersion 1 (18 Nov 2026): a wrong label shape (product-label) also gets the official label close-up.
 const labelFix=record.reviewChecklistVersion===1&&findings.some(f=>f.id==='label-wording'||labelOn&&f.id==='product-label')?await sku.generationLabel(record):null;
 const v1=policy.conformance(record),{width,height}=state.original,refRoles=[...record.attachments.map(a=>({role:a.roles.join(', ')})),...(labelFix?[{role:'official label close-up: copy its words and shape exactly'}]:[])];
 // Renumber the execution brief when a saved artwork is prepended.
 const brief=record.prompt.replace(/Product reference image\(s\) 1–(\d+)/g,(_,n)=>'Product reference image(s) 2–'+(Number(n)+1)).replace(/Image (\d+)/g,(_,n)=>'Image '+(Number(n)+1)).replace(/reference image (\d+)/g,(_,n)=>'reference image '+(Number(n)+1));
 const promptOf=decision=>correction.promptFor({decision,findings},{attachments:refRoles},brief,v1?{compact:true,limit:CORRECTION_PROMPT_LIMIT}:{});
 // Everything that would stop dispatch is checked inside the diagnosis contract, so
 // the bounded repair can fix it before any image is paid for.
 const check=d=>{correction.validateDecision(d,findings,{labelRepair:labelOn,productNames:record.productNameProtectionVersion===correction.PRODUCT_NAME_VERSION});if(['local_edit','regenerate'].includes(d.action)&&!state.candidate){if(d.action==='local_edit')correction.regionsMask(d,width,height);promptOf(d);}return d;};
 let stage='preflight';
 try{
  if(!state.decision){
   // No paid diagnosis when even a minimal instruction could not be dispatched.
   if(!['local_edit','regenerate'].some(action=>{try{promptOf({action,instruction:'Correct only the confirmed defects.'});return true;}catch(e){if(e.code!=='CORRECTION_PROMPT_LIMIT')throw e;return false;}}))throw Object.assign(Error('Correction prompt exceeds its limit before any instruction; no diagnosis or image request sent'),{code:'CORRECTION_PROMPT_LIMIT'});
   stage='diagnosis';state.status='diagnosing';await save();
   const diagnosisImages=sku.enabled(record)?(await sku.reviewImages(record,{artwork:original,artworkId:'finished-artwork',artworkLabel:'Actual artwork'})).images:[{id:'finished-artwork',label:'Actual artwork',imageData:uri(original)},...record.attachments.map(a=>({id:a.assetId,label:a.roles.join(', '),imageData:a.imageData}))];
   state.decision=await runtime.stage(id,'review','creative-reviewer','lean-correction-plan-'+key+'.json',()=>runtime.provider.reason({contextKind:'lean-correction',strictSchema:true,instructions:correction.instructions+(labelOn?correction.LABEL_REPAIR:''),input:{findings,requirements:state.review.requirements},images:diagnosisImages,schema:correction.schema,maxOutputTokens:10000,...(require('../lean/sku-evidence').imageLimit(record)?{imageLimit:require('../lean/sku-evidence').imageLimit(record)}:{}),validate:check},budget),{scope});await save();
  }
  stage='decision';const decision=check(state.decision);
  if(!['local_edit','regenerate'].includes(decision.action))return;
  // correctionScopeVersion 1: the planner's whole-page regenerate for a non-wording finding is a new layout; not sent.
  const plannerSkip=targeted&&!state.candidate?correction.plannerSkip(decision):null;if(plannerSkip){state.correctionScope={...state.correctionScope,skipped:plannerSkip,note:'Needs a new layout; not auto-corrected.'};await save();return;}
  if(!state.candidate){
   let region,mask;
   if(decision.action==='local_edit'){region=correction.regionsMask(decision,width,height);mask=await masked.pngMask(region,width,height);}
   const prompt=promptOf(decision);
   stage='image';state.status='correcting';await save();
   const sourceName='lean-anchor-'+key+'.png',maskName=mask?'lean-mask-'+key+'.png':null;
   await runtime.store.save(id,sourceName,original);if(mask)await runtime.store.save(id,maskName,mask);
   await runtime.store.save(id,'lean-binding-'+key+'.json',{brandId:record.brandId,scope,sourceName,sourceSha256:hash(original),maskName,maskSha256:mask?hash(mask):null});
   const anchor={assetId:'lean-artwork-anchor',bindingKey:key,ownership:'generated-project-reference',roles:['visual-style'],sha256:hash(original),imageData:uri(original)};
   const result=await runtime.provider.generate({prompt,attachments:[anchor,...record.attachments,...(labelFix?[labelFix]:[])],mask,quality:'high',model:record.option.model,size:state.originalFit||record.option.model==='gpt-image-2'?require('./placements').generationSize(width,height).size:'auto',scope,resolvedLeanBrief:true,requestKey:fingerprint([id,record.packageHash,'correction',decision,hash(original)])},budget);
   stage='restore';const raw=Buffer.from(result.imageData.split(',')[1],'base64');
   await saveImage(runtime,id,'static-lean-candidate-raw-'+key+'.png',raw,scope);
   // Exact-canvas jobs: fit the corrected image to the original's exact size before restoring
   // protected pixels, so both images share one pixel grid.
   let corrected=raw;if(state.originalFit){const fitted=await require('./exact-canvas').fit(raw,width,height,fitOptions(record));state.candidateFit={method:fitted.method,scale:fitted.scale,shapeDifference:fitted.shapeDifference,trimmed:fitted.trimmed,added:fitted.added,source:fitted.source,...(fitted.edge?{edge:fitted.edge}:{})};corrected=fitted.bytes;}
   // correctionAlignVersion 1 (9 Nov 2026): the model can return the scene zoomed and shifted;
   // line it up with the original (even zoom + shift, edit-align.js) so restored pixels meet it cleanly.
   if(region&&align){const meta=await sharp(corrected).metadata();if(meta.width===width&&meta.height===height){const lined=await require('./edit-align').align(original,corrected,region,width,height);state.candidateAlignment=lined.alignment;corrected=lined.bytes;}}
   const restored=region?await masked.restore(original,corrected,region,{transitionPixels:3}):{bytes:corrected};
   if(region){state.maskProof={outsideMaskChangedPixels:restored.outsideMaskChangedPixels,maskedPixels:restored.maskedPixels};if(restored.outsideMaskChangedPixels!==0)throw Error('Correction changed protected pixels');}
   state.candidate=await saveImage(runtime,id,'static-lean-candidate-'+key+'.png',restored.bytes,scope);await save();
  }
  stage='verification';
  if(!state.candidateReview){state.status='checking-correction';await save();state.candidateReview=await inspect(runtime,id,record,await imageBytes(runtime,id,state.candidate),'lean-candidate-review-'+key+'.json',budget,{original,decision});await save();}
  if(v1?correction.acceptCandidate(state.candidateReview,state.candidateReview.requirements,state.review,targeted):correction.safeCandidate(state.candidateReview,state.candidateReview.requirements))state.selected='candidate';
 }catch(e){
  if(stage==='verification'&&state.candidate&&!deterministic.has(e.code))throw e;
  state.selected='original';state.correctionFailure={stage,message:e.message,code:e.code||null,at:new Date().toISOString()};await save();
 }
}
// Story redraw v1 (user decision, 17 Nov 2026, live test: 3 of 4 Duroflex stories put words or the logo in the bands
// Instagram covers; that layout finding was never corrected). When the measured story safe-zone check fails, the
// story is drawn once more with the measured problem described. The redraw gets an ordinary full check (it is a new
// picture, not a masked fix) and is kept only if its safe-zone check passes and it has no problem the original lacked.
async function redrawStory(runtime,id,record,state,{findings,key,scope,budget,save,job}){
 const story=findings.find(f=>f.id===require('../lean/marketing-rules').STORY_ID);let stage='preflight';
 try{
  if(!state.candidate){
   const exact=job.runtimeConfig?.exactCanvasVersion===1,extraAttachments=await extras(record);
   const line='\n\nSTORY SAFE AREA (one redraw): the previous drawing failed the measured check: '+String(story.evidence||'').slice(0,240)+' Keep every word, the logo and any button inside the middle band of the picture, below the top 14% and above the bottom 20% of the height. Leave those top and bottom bands as plain background or scene. Everything else stays as briefed.';
   state.decision={action:'redraw',reason:'story-safe-zone',version:1};stage='image';state.status='correcting';await save();
   const result=await runtime.provider.generate({prompt:record.prompt+(exact?endsLine(record):'')+line,attachments:[...record.attachments,...extraAttachments],quality:'high',model:record.option.model,size:exact||record.option.model==='gpt-image-2'?require('./placements').generationSize(record.canvas.width,record.canvas.height).size:'auto',scope,resolvedLeanBrief:true,requestKey:fingerprint([id,record.packageHash,'story-redraw'])},budget);
   let produced=Buffer.from(result.imageData.split(',')[1],'base64');
   if(exact){await saveImage(runtime,id,'static-lean-candidate-raw-'+key+'.png',produced,scope);const fitted=await require('./exact-canvas').fit(produced,record.canvas.width,record.canvas.height,{...fitOptions(record),edgeLines:job.runtimeConfig?.edgeLineVersion===1});state.candidateFit={method:fitted.method,scale:fitted.scale,shapeDifference:fitted.shapeDifference,trimmed:fitted.trimmed,added:fitted.added,source:fitted.source,...(fitted.edgeLines?{edgeLines:fitted.edgeLines}:{})};produced=fitted.bytes;}
   state.candidate=await saveImage(runtime,id,'static-lean-candidate-'+key+'.png',produced,scope);await save();
  }
  stage='verification';
  if(!state.candidateReview){state.status='checking-correction';await save();state.candidateReview=await inspect(runtime,id,record,await imageBytes(runtime,id,state.candidate),'lean-candidate-review-'+key+'.json',budget);await save();}
  const clear=r=>(r?.report?.checks||[]).filter(c=>c.result==='clear_mismatch').map(c=>c.id),before=new Set(clear(state.review)),after=clear(state.candidateReview);
  const better=state.candidateReview?.status==='completed'&&!after.includes(story.id)&&after.every(x=>before.has(x));if(better)state.selected='candidate';
  state.correctionScope={...(state.correctionScope||{}),note:better?'Story redrawn once so words and logo stay clear of the covered bands.':'Story redrawn once; the redraw was not better, so the original is kept.'};await save();
 }catch(e){
  if(stage==='verification'&&state.candidate&&!deterministic.has(e.code))throw e;
  state.selected='original';state.correctionFailure={stage,message:e.message,code:e.code||null,at:new Date().toISOString()};await save();
 }
}
// Layout redraw v1 (Neha, 22 Nov 2026: "Yes, one redraw"). Of 231 live designs since 12 Nov, 84 were flagged and only 1
// was fixed automatically: layout findings got no redraw (9 Nov decision), edge fit was used 0 of 16 times (its new
// border always left seams), and the measured story redraw cannot run on the hosted Studio (no text reader there).
// New lean jobs pin layoutRedrawVersion 1: when the check finds ANY layout problem, the page is drawn once more from
// the same brief with every finding described (wording, logo or product findings ride along). The redraw gets a full
// check and is kept only if it has fewer problems and nothing new; otherwise the original stays. It uses the page's
// one correction slot (one image and one check), replacing the local repaint, edge fit and story redraw for that page.
const REDRAW_VERSION=1;
// Variety memory v1 (25 Nov 2026, lean/variety.js): only with client creative direction (the scenes it records).
function varietyOn(job){return job.runtimeConfig?.varietyVersion===1&&job.runtimeConfig?.creativeDirectionVersion===1&&!!job.creativeDirection;}
function redrawLine(record,findings){
 const story=record.input?.marketing?.storyPages?.[record.placementId];
 const items=findings.slice(0,8).map((f,i)=>(i+1)+'. '+String(f.name||f.id).slice(0,60)+': '+String(f.evidence||'').replace(/\s+/g,' ').slice(0,260));
 return '\n\nONE REDRAW: the previous drawing of this page was checked and failed on these points:\n'+items.join('\n')+'\nDraw the whole page again from this brief so that every point above is fixed. Keep the complete product inside the picture with a clear margin on every side; nothing essential may touch or be cut by an edge. Add no words, labels, arrows, symbols or marks that the brief does not ask for.'+require('../lean/product-frame').redrawLine(record,findings)+require('../lean/product-frame').stackRedrawLine(record,findings)+(story?' This is a full-screen story: keep every word, the logo and any button inside the middle band, below the top 14% and above the bottom 20% of the height; leave those bands as plain background or scene.':'')+' Everything else stays as briefed.';
}
async function redrawLayout(runtime,id,record,state,{findings,key,scope,budget,save,job}){
 let stage='preflight';
 try{
  if(!state.candidate){
   const exact=job.runtimeConfig?.exactCanvasVersion===1,extraAttachments=await extras(record);
   // Fold redraw v1 (23 Nov 2026): a folded face is drawn again panel by panel, so every fold stays where the print puts it.
   const folded=state.foldPanels?foldLayout(job,record):null;
   state.decision={action:'redraw',reason:'layout',version:REDRAW_VERSION,requirementIds:findings.map(f=>f.id),...(folded?{foldRedrawVersion:require('./fold-panels').REDRAW_VERSION}:{})};stage='image';state.status='correcting';await save();
   if(folded){
    const request={prompt:record.prompt,attachments:[...record.attachments,...extraAttachments],quality:'high',model:record.option.model,scope,resolvedLeanBrief:true};
    state.candidate=await saveImage(runtime,id,'static-lean-candidate-'+key+'.png',await drawPanels(runtime,id,record,state,{request,folded,key,scope,budget,save,job,redraw:redrawLine(record,findings)}),scope);await save();
   }else{
   const result=await runtime.provider.generate({prompt:record.prompt+(exact?endsLine(record):'')+redrawLine(record,findings),attachments:[...record.attachments,...extraAttachments],quality:'high',model:record.option.model,size:exact||record.option.model==='gpt-image-2'?require('./placements').generationSize(record.canvas.width,record.canvas.height).size:'auto',scope,resolvedLeanBrief:true,requestKey:fingerprint([id,record.packageHash,'layout-redraw'])},budget);
   let produced=Buffer.from(result.imageData.split(',')[1],'base64');
   if(exact){await saveImage(runtime,id,'static-lean-candidate-raw-'+key+'.png',produced,scope);const fitted=await require('./exact-canvas').fit(produced,record.canvas.width,record.canvas.height,{...fitOptions(record),edgeLines:job.runtimeConfig?.edgeLineVersion===1});state.candidateFit={method:fitted.method,scale:fitted.scale,shapeDifference:fitted.shapeDifference,trimmed:fitted.trimmed,added:fitted.added,source:fitted.source,...(fitted.edge?{edge:fitted.edge}:{}),...(fitted.edgeLines?{edgeLines:fitted.edgeLines}:{})};produced=fitted.bytes;}
   state.candidate=await saveImage(runtime,id,'static-lean-candidate-'+key+'.png',produced,scope);await save();
   }
  }
  stage='verification';
  if(!state.candidateReview){state.status='checking-correction';await save();state.candidateReview=await inspect(runtime,id,record,await imageBytes(runtime,id,state.candidate),'lean-candidate-review-'+key+'.json',budget);await save();}
  const better=redrawBetter(state.review,state.candidateReview);if(better)state.selected='candidate';
  state.correctionScope={...(state.correctionScope||{}),note:better?'Redrawn once to fix what the check found.':'Redrawn once; the redraw was not better, so the original is kept.'};await save();
 }catch(e){
  if(stage==='verification'&&state.candidate&&!deterministic.has(e.code))throw e;
  state.selected='original';state.correctionFailure={stage,message:e.message,code:e.code||null,at:new Date().toISOString()};await save();
 }
}
// Kept only when the re-check finished, found fewer problems, and every problem it found was already there before.
function redrawBetter(before,after){
 if(after?.status!=='completed'||!Array.isArray(after.report?.checks))return false;
 const clear=r=>(r?.report?.checks||[]).filter(c=>c.result==='clear_mismatch').map(c=>c.id),was=new Set(clear(before)),now=clear(after);
 return now.length<was.size&&now.every(x=>was.has(x));
}
// Edge fit v1 (fix 6): one masked edit draws a new border around the scaled-down artwork (lean/edge-extend.js).
async function extendEdges(runtime,id,record,state,{findings,original,key,scope,budget,save}){
 const ee=require('../lean/edge-extend'),{width,height}=state.original;let stage='preflight';
 try{
  if(!state.candidate){
   const inner=state.decision?.inner||ee.placement(width,height,ee.sides(findings)),d=await ee.derive(original,width,height,inner);
   state.decision={action:'extend_edges',version:ee.VERSION,requirementIds:findings.map(f=>f.id),reason:'Content is cut off by the canvas edge.',instruction:'Scale the artwork down evenly and continue the scene into the new border.',inner,regions:[],protectedRegions:[]};
   state.correctionScope={...state.correctionScope,edgeFit:{version:ee.VERSION,scale:inner.scale,findings:findings.map(f=>f.id)}};
   stage='image';state.status='correcting';await save();
   const anchorName='lean-edge-anchor-'+key+'.png',maskName='lean-edge-mask-'+key+'.png';
   await runtime.store.save(id,anchorName,d.anchor);await runtime.store.save(id,maskName,d.mask);
   await runtime.store.save(id,'lean-binding-'+key+'.json',{kind:'edge-extend',version:ee.VERSION,brandId:record.brandId,scope,sourceSha256:hash(original),inner,anchorName,anchorSha256:hash(d.anchor),maskName,maskSha256:hash(d.mask)});
   const anchor={assetId:'lean-edge-anchor',bindingKey:key,ownership:'generated-project-reference',roles:['visual-style'],sha256:hash(d.anchor),imageData:uri(d.anchor)};
   const result=await runtime.provider.generate({prompt:ee.prompt(record,findings),attachments:[anchor,...record.attachments],mask:d.mask,quality:'high',model:record.option.model,size:require('./placements').generationSize(width,height).size,scope,resolvedLeanBrief:true,requestKey:fingerprint([id,record.packageHash,'edge-extend',hash(original)])},budget);
   stage='restore';const raw=Buffer.from(result.imageData.split(',')[1],'base64');
   await saveImage(runtime,id,'static-lean-candidate-raw-'+key+'.png',raw,scope);
   let edited=raw;if(state.originalFit){const fitted=await require('./exact-canvas').fit(raw,width,height,fitOptions(record));state.candidateFit={method:fitted.method,scale:fitted.scale,shapeDifference:fitted.shapeDifference,trimmed:fitted.trimmed,added:fitted.added,source:fitted.source};edited=fitted.bytes;}
   const meta=await sharp(edited).metadata();if(meta.width===width&&meta.height===height){const lined=await require('./edit-align').align(d.anchor,edited,d.region,width,height);state.candidateAlignment=lined.alignment;edited=lined.bytes;}
   state.candidate=await saveImage(runtime,id,'static-lean-candidate-'+key+'.png',await ee.restore(edited,d.small,inner,width,height),scope);await save();
  }
  stage='verification';
  if(!state.candidateReview){state.status='checking-correction';await save();state.candidateReview=await inspect(runtime,id,record,await imageBytes(runtime,id,state.candidate),'lean-candidate-review-'+key+'.json',budget,{original,decision:state.decision});await save();}
  if(correction.acceptCandidate(state.candidateReview,state.candidateReview.requirements,state.review,state.decision.requirementIds))state.selected='candidate';
 }catch(e){
  if(stage==='verification'&&state.candidate&&!deterministic.has(e.code))throw e;
  state.selected='original';state.correctionFailure={stage,message:e.message,code:e.code||null,at:new Date().toISOString()};await save();
 }
}
// Fold panels v1 (Neha, 21 Nov 2026: "Draw panels separately"). Only pinned jobs whose face has a fold.
function foldLayout(job,record){
 if(job.runtimeConfig?.foldPanelVersion!==1)return null;
 const d=job.selection.find(s=>s.id===record.placementId)?.description;
 const lay=require('./fold-panels').layout(d?.print,record.canvas.width,record.canvas.height);
 return lay?{...lay,print:d.print,faceIndex:d.printSet?.index||1,faceLabel:d.printSet?.label||null}:null;
}
// Each panel is its own request at the panel's shape, fitted to the panel's exact pixels and saved before the next
// one starts, so a resumed unit never redraws a saved panel. Panels after the first see the first as a continuity
// reference (brand-isolation verifyFoldAnchor). The joined face is then checked like any other picture.
// Fold logo v1: only the panel named in record.foldLogo gets the logo picture; the others get record.foldLogo.prompt.
// Fold redraw v1 (redraw: the ONE REDRAW lines): the same drawing into state.candidatePanels with their own request
// identities and files; the first redrawn panel is the continuity reference for the rest.
async function drawPanels(runtime,id,record,state,{request,folded,key,scope,budget,save,job,redraw=null}){
 const fp=require('./fold-panels'),fit=require('./exact-canvas').fit,n=folded.panels.length,logo=record.foldLogo;
 const field=redraw?'candidatePanels':'panels',kind=redraw?'redraw-panel':'panel',prefix=redraw?'static-lean-candidate-panel-':'static-lean-panel-';
 if(!redraw)state.foldPanels={version:fp.VERSION,fold:folded.fold,foldsPx:folded.foldsPx,panelWidthsPx:folded.panels.map(p=>p.width)};state[field]??=[];
 for(const panel of folded.panels){
  if(state[field][panel.index]){await imageBytes(runtime,id,state[field][panel.index]);continue;}
  let anchor=null;
  if(panel.index>0){const first=state[field][0],bytes=await imageBytes(runtime,id,first);anchor=fp.anchor(bytes,key,first.sha256);}
  const here=!logo||logo.panel===panel.index,base=(here?request.prompt:logo.prompt)+(redraw||'');
  const attachments=here?request.attachments:fp.withoutLogo(request.attachments,logo);
  const result=await runtime.provider.generate({...request,prompt:fp.prompt(base,{print:folded.print,faceIndex:folded.faceIndex,faceLabel:folded.faceLabel,panel,count:n,anchored:!!anchor,logo:logo?(here?'here':logo.role):null,redraw:!!redraw}),attachments:anchor?[...attachments,anchor]:attachments,size:require('./placements').generationSize(panel.width,panel.height).size,requestKey:fingerprint([id,record.packageHash,kind,panel.index])},budget);
  const raw=Buffer.from(result.imageData.split(',')[1],'base64');
  await saveImage(runtime,id,prefix+'raw-'+key+'-'+panel.index+'.png',raw,scope);
  const fitted=await fit(raw,panel.width,panel.height,{edgeLines:job.runtimeConfig?.edgeLineVersion===1,...(record.edgeFillVersion===1?{plainEnds:true}:{})});
  state[field][panel.index]={index:panel.index,...await saveImage(runtime,id,prefix+key+'-'+panel.index+'.png',fitted.bytes,scope),fit:{method:fitted.method,scale:fitted.scale,shapeDifference:fitted.shapeDifference,trimmed:fitted.trimmed,added:fitted.added,source:fitted.source}};
  await save();
 }
 const parts=[];for(const p of state[field])parts.push(await imageBytes(runtime,id,p));
 state[redraw?'candidateFit':'originalFit']={method:'fold-panels',panels:n,foldsPx:folded.foldsPx};
 return fp.join(parts,folded);
}
async function generate(runtime,id,record,budget){
 const job=await runtime.store.read(id);validateRecord(job,record);
 // Image retry allowance v1 (DEF-277): used only by jobs pinning imageRetryVersion 1 (provider.js).
 budget=require('./image-retry-allowance').wrap(runtime.store,id,budget);
 const key=fingerprint([record.route,record.placementId]).slice(0,24),stateFile='lean-state-'+key+'.json',scope={conceptId:record.conceptId,route:record.route,placementId:record.placementId};
 let state=await read(runtime,id,stateFile)||{version:1,packageHash:record.packageHash,status:'generating',selected:'original',startedAt:new Date().toISOString()};
 if(state.packageHash!==record.packageHash)throw Error('Lean checkpoint does not match its saved plan');
 if(state.original)await imageBytes(runtime,id,state.original);
 if(state.candidate)await imageBytes(runtime,id,state.candidate);
 if(state.status==='completed')return publishResult(runtime,id,record,state);
 const save=()=>runtime.store.save(id,stateFile,state),taskId=await unitTask(runtime,id,'lean-artwork-'+key);
 await runtime.beginTask(id,'start-'+taskId,{scope,agent:'graphic-designer',description:'Creating artwork',outcome:'One shared plan, two complete image options.',details:{taskId,taskKind:'generation'}});
 try{
  if(!state.original){
   // exactCanvasVersion 1 (8 Nov 2026): both models get the exact-shape size and every image is
   // fitted to the format's exact pixels (exact-canvas.js). Older jobs keep their saved contract.
   const exact=job.runtimeConfig?.exactCanvasVersion===1;
   // labelGenerationVersion 1: the official label close-up goes last (prompt line written at planning).
   const extraAttachments=await extras(record);
   const request={prompt:record.prompt,attachments:[...record.attachments,...extraAttachments],quality:'high',model:record.option.model,size:exact||record.option.model==='gpt-image-2'?require('./placements').generationSize(record.canvas.width,record.canvas.height).size:'auto',scope,resolvedLeanBrief:true,requestKey:fingerprint([id,record.packageHash,'original'])};
   // foldPanelVersion 1 (21 Nov 2026): a folded print face is drawn panel by panel and joined exactly at the fold.
   const folded=foldLayout(job,record);
   if(folded){await save();state.original=await saveImage(runtime,id,'static-lean-'+key+'.png',await drawPanels(runtime,id,record,state,{request,folded,key,scope,budget,save,job}),scope);state.status='checking';await save();await publishResult(runtime,id,record,state);}
   else{
   if(exact)request.prompt+=endsLine(record);
   await save();const result=await runtime.provider.generate(request,budget);
   let produced=Buffer.from(result.imageData.split(',')[1],'base64');
   if(exact){await saveImage(runtime,id,'static-lean-raw-'+key+'.png',produced,scope);const fitted=await require('./exact-canvas').fit(produced,record.canvas.width,record.canvas.height,{...fitOptions(record),edgeLines:job.runtimeConfig?.edgeLineVersion===1});state.originalFit={method:fitted.method,scale:fitted.scale,shapeDifference:fitted.shapeDifference,trimmed:fitted.trimmed,added:fitted.added,source:fitted.source,...(fitted.edge?{edge:fitted.edge}:{}),...(fitted.edgeLines?{edgeLines:fitted.edgeLines}:{})};produced=fitted.bytes;}
   state.original=await saveImage(runtime,id,'static-lean-'+key+'.png',produced,scope);state.status='checking';await save();await publishResult(runtime,id,record,state);
   }
  }
  const original=await imageBytes(runtime,id,state.original);
  if(!state.review){state.status='checking';await save();state.review=await inspect(runtime,id,record,original,'lean-review-'+key+'.json',budget);await save();}
  const findings=state.review.report.checks.filter(c=>c.result==='clear_mismatch');
  // correctionScopeVersion 1 (9 Nov 2026): size/position/crop/composition findings are not auto-corrected
  // (lean/correction.js scope); only the locally fixable ones go to the single correction.
  const scoped=job.runtimeConfig?.correctionScopeVersion===1&&findings.length?(state.correctionScope?.version===1?state.correctionScope:correction.scope(findings)):null;
  if(scoped&&!state.correctionScope){state.correctionScope=scoped;await save();}
  // layoutRedrawVersion 1 (22 Nov 2026): any layout finding → one full redraw with every finding described (see redrawLayout).
  // foldRedrawVersion 1 (23 Nov 2026): folded faces get it too, drawn panel by panel; earlier jobs keep their correction.
  if(findings.length&&!state.correctionFailure&&job.runtimeConfig?.layoutRedrawVersion===REDRAW_VERSION&&(!state.foldPanels||job.runtimeConfig?.foldRedrawVersion===1)&&scoped?.layout?.length)await redrawLayout(runtime,id,record,state,{findings,key,scope,budget,save,job});
  else if(findings.length&&!state.correctionFailure&&!scoped?.skipped)await correct(runtime,id,record,state,{findings:scoped?findings.filter(f=>scoped.fixable.includes(f.id)):findings,original,key,scope,budget,save,align:job.runtimeConfig?.correctionAlignVersion===1,targeted:scoped?scoped.fixable:null});
  // edgeFitVersion 1 (10 Nov 2026): content cut by the canvas edge, with nothing locally fixable, gets room instead.
  else if(findings.length&&!state.correctionFailure&&scoped?.skipped==='layout-only'&&job.runtimeConfig?.storyRedrawVersion===1&&findings.some(f=>f.id===require('../lean/marketing-rules').STORY_ID))await redrawStory(runtime,id,record,state,{findings,key,scope,budget,save,job});
  // Edge fit scales the whole face, which would move the fold; folded panel faces skip it.
  else if(findings.length&&!state.correctionFailure&&scoped?.skipped==='layout-only'&&job.runtimeConfig?.edgeFitVersion===1&&!state.foldPanels){const cut=require('../lean/edge-extend').edgeFindings(findings,correction.isLayout);if(cut.length)await extendEdges(runtime,id,record,state,{findings:cut,original,key,scope,budget,save});}
  state.status='completed';state.finishedAt=new Date().toISOString();delete state.error;await save();const result=await publishResult(runtime,id,record,state);
  await runtime.finishTask(id,'complete-'+taskId,{scope,artifactRefs:[(state.selected==='candidate'?state.candidate:state.original).filename.replace(/\./g,'-')],agent:'graphic-designer',description:'Artwork saved',outcome:state.selected==='candidate'?(policy.conformance(record)?'Checked correction selected; original preserved.':'Verified correction selected; original preserved.'):state.correctionFailure?'Original artwork retained; the optional correction could not finish.':'Saved artwork retained with its conformance record.',details:{taskId,taskKind:'generation'}});return result;
 }catch(e){
  state.status='interrupted';state.error={message:e.message,code:e.code||null,at:new Date().toISOString()};await save();await publishResult(runtime,id,record,state);
  // Close the task so the activity view never shows this unit running forever.
  try{if(runtime.log)await runtime.log(id,'task.failed','fail-'+taskId,{scope,agent:'graphic-designer',description:'Artwork could not finish',outcome:'Saved checkpoints are preserved; continue the project to resume.',details:{taskId,taskKind:'generation'}});}catch{}
  throw e;
 }
}
module.exports={plan,generate,validateRecord,inspect,publishResult,redrawLine,redrawBetter,REDRAW_VERSION};
