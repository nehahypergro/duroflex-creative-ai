'use strict';
// Shared fixture for the 30 Nov 2026 QA regression tests (group C): the REAL lean workflow (plan, generate, inspect,
// correct, redraw) driven through the REAL OpenAIProvider, JobStore budget and request transport. Only the OpenAI
// endpoint is a stub (a fake fetch) whose answers are built from the request the engine sends. No network, no paid call.
// Adapted from tests/creative-ai/lean-main-flow.test.js and docs/qa/automation/run1130-p1-engine-ai-workflow.js.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),sharp=require('sharp');
const R=p=>require(path.join(__dirname,'../..',p));
const {JobStore}=R('lib/creative-ai/runtime/store'),flow=R('lib/creative-ai/runtime/lean-workflow'),planning=R('lib/creative-ai/lean/planning'),policy=R('lib/creative-ai/runtime/lean-policy');
const USAGE={input_tokens:1200,output_tokens:300,input_tokens_details:{cached_tokens:0}},IMAGE_USAGE={input_tokens:1300,output_tokens:6240,input_tokens_details:{text_tokens:500,image_tokens:800}};
const json=(status,body,headers={})=>new Response(body===undefined?'':typeof body==='string'?body:JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
const completed=(id,out,usage=USAGE)=>({id,status:'completed',output:[{type:'message',content:[{type:'output_text',text:typeof out==='string'?out:JSON.stringify(out)}]}],usage});
const plain503=()=>json(503,{error:{code:'server_error',message:'overloaded'}});
const TIMEOUT=()=>new DOMException('The operation was aborted due to timeout','TimeoutError');
function planFor(input){
 return {...(input?.checklist?.setRules?{setRules:['The same product colourway and label on every page','The same bright bedroom family on every page']}:{}),message:'Comfort at home',audience:'Shoppers',objective:'Consideration',insight:{text:'A comfortable home matters',basis:'hypothesis'},desiredAction:'Explore',concept:'A clear choice',
  guidanceDecisions:[...input.brand.mandatory,...input.brand.preferences,...input.format.guidance.mandatory].map(r=>({id:r.id,decision:'apply',reason:'Applicable supplied requirement'})),
  pages:input.format.pages.map((p,i)=>({id:p.id,purpose:p.name,copy:p.text==='none'?[]:[{role:'headline',text:'Comfort at home'+(i?' '+(i+1):''),factIds:[]}],artDirection:'Product on the right, copy left; follow the brand direction',hierarchy:'Headline then product',palette:'Use brand colours',typography:p.text==='none'?'No campaign text':input.brand.fonts[0].family+' Bold 700',spatial:Object.fromEntries(planning.spatialFields.map(k=>[k,k==='logoPlacement'?'Follow resolved logo inclusion and corner policy':'Follow this page’s resolved hierarchy with natural breathing room'])),formatConstraints:['Flat artwork, no mockup']})),omitted:[]};
}
const kindOf=body=>{const props=Object.keys(body?.text?.format?.schema?.properties||{});return props.includes('pages')?'planning':props.includes('checks')?'review':props.includes('action')?'correction':props.includes('labelWords')?'fingerprint':props.includes('room')?'space':props.includes('look')?'reference':'other';};
const STORY=[{id:'story-1',description:{name:'Instagram story',platform:'Instagram',formatId:'instagram-story',dimensions:{width:1080,height:1920}},jobInputs:{logoPolicy:{treatment:'include',reason:'Official logo required'}}}];
// Virtual clock: provider sleeps advance it, so long waits (Retry-After, planner limits) take no real time.
const realNow=Date.now;let clock=0;
function startClock(){clock=0;Date.now=()=>realNow()+clock;}
function stopClock(){Date.now=realNow;}
// scenario: {brand, mismatch:[ids], answers:{planning|review|correction|fingerprint|reference|image:(n,call,captured)=>Response|undefined},
//            configPatch(runtimeConfig), story, ocr, labelOcr}
async function fixture(t,scenario={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qa1130-groupc-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'output/cost-tracking'),{recursive:true});
 await fs.copyFile(path.join(__dirname,'../../output/cost-tracking/currency.json'),path.join(root,'output/cost-tracking/currency.json'));
 const brand=scenario.brand||'Duroflex',brandId='brand-'+brand.toLowerCase(),store=new JobStore(path.join(root,'output/creative-ai/jobs'));
 const bytes=await sharp({create:{width:1024,height:1024,channels:3,background:'#345678'}}).png().toBuffer(),data='data:image/png;base64,'+bytes.toString('base64');
 const art=await sharp({create:{width:1024,height:1024,channels:3,background:'#c08040'}}).png().toBuffer();
 const intake={brandId,brandUrl:'https://'+brand.toLowerCase()+'.test/',brief:'Introduce this exact SKU.',productName:brand+' Product',productPageUrl:'https://'+brand.toLowerCase()+'.test/products/exact',productVariantId:'queen',originalArtworkVersion:1,leanWorkflowVersion:1,conceptRoutes:['continuity'],approvedLogoReference:{assetId:'approved-logo'},productReferencePolicy:{sourceAssetId:'sku-photo',referenceAssetIds:['sku-photo'],variant:{id:'queen',sku:'EXACT-Q',name:'Queen'}}};
 const selection=scenario.story?STORY:[{id:'page-1',description:{name:'Flyer face 1',formatId:'flyer',dimensions:{width:1024,height:1024}},jobInputs:{logoPolicy:{treatment:'include',reason:'Official logo required'}}}];
 const base=R('lib/creative-ai/runtime/config').loadConfig(path.join(root,'no-config'));
 const config={...policy.configure({...base,apiKey:'sk-qa-stub-not-a-real-key',reasoningBackground:true,reasoningStore:true,reasoningInputTransport:'inline',imageInputTransport:'multipart',distributed:null,maxConcurrentUnits:2},{leanWorkflowVersion:1}),maxReasoningCalls:100,jobTimeoutMs:3600000,estimatedSpend:{maxUsd:100,reasoningUsd:1,imageUsd:1}};
 if(scenario.configPatch)scenario.configPatch(config);
 const job=await store.create(intake,config,selection);
 const context={job,intake,brand:{id:brandId,name:brand,canvasAssets:{fonts:[{approved:true,brandId,family:brand==='Duroflex'?'Poppins':'Source Sans Pro',weight:700,style:'normal'}]}},research:{brandKnowledge:{brandId},dossier:{version:1,event:'research.completed',researchId:'live-test-'+brand.toLowerCase(),brandName:brand,demo:false,completedAt:'2026-11-08T00:00:00.000Z',sources:[{id:'source-product-page',kind:'product',label:'Official product page',reference:intake.productPageUrl,collectedAt:'2026-11-08T00:00:00.000Z',status:'available'}],assets:[{id:'sku-photo',kind:'product',label:'Exact SKU photo',sourceIds:['source-product-page'],imageData:data},{id:'approved-logo',kind:'logo',label:'Approved logo',sourceIds:['source-product-page'],imageData:data}],findings:[]},productBriefEvidence:{productProfileId:'product-exact',assetIds:['sku-photo'],evidence:[{factId:'fact-1'}]},facts:[{id:'fact-1',status:'supported',text:'Supported feature',sourceIds:[]}]},guardian:{requirements:[{id:'identity',text:'Preserve exact product identity'}],preferences:[],visualRules:[]}};
 const {OpenAIProvider}=R('lib/creative-ai/runtime/provider'),real=new OpenAIProvider(config);real.sleep=async ms=>{clock+=ms;};
 const captured={},sent={reference:0,planning:0,review:0,correction:0,fingerprint:0,space:0,other:0,image:0},answers=scenario.answers||{},posts=[];
 const offline=global.fetch;
 global.fetch=async(input,options={})=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(url.hostname!=='api.openai.com')return offline(input,options);
  let body=options.body;if(typeof body==='string'){try{body=JSON.parse(body);}catch{}}
  const c={path:url.pathname,method:(options.method||'GET').toUpperCase(),body};
  if(c.path==='/v1/responses/input_tokens')return json(200,{object:'response.input_tokens',input_tokens:1500});
  if(c.path==='/v1/responses'&&c.method==='POST'){
   const kind=kindOf(c.body),n=sent[kind]++;posts.push(kind+(c.body?.model?':'+c.body.model:'')+(c.body?.background?':bg':''));
   const custom=answers[kind]?.(n,c,captured[kind]);if(custom!==undefined)return custom;
   if(kind==='planning')return json(200,completed('resp_plan_'+n,planFor(captured.planning.input)));
   if(kind==='review')return json(200,completed('resp_review_'+n,{checks:captured.review.input.requirements.map(r=>({id:r.id,result:(scenario.mismatch||[]).includes(r.id)&&!captured.review.input.correction&&!captured.review.redrawn?'clear_mismatch':'no_mismatch',evidence:'Observed '+r.name,location:'Top left'}))}));
   if(kind==='correction')return json(200,completed('resp_corr_'+n,{action:'local_edit',requirementIds:(scenario.mismatch||['copy-0']).slice(0,1),reason:'Visible wrong headline',instruction:'Correct headline only',regions:[{label:'Headline',x:50,y:50,width:100,height:100}],protectedRegions:[{label:'Visible product',x:400,y:400,width:500,height:500}]}));
   if(kind==='fingerprint')return json(200,completed('resp_fp_'+n,{features:[{feature:'Quilted top panel',where:'top surface'},{feature:'Grey side border',where:'side'},{feature:'Corner label',where:'front corner'}],labelWords:'',photoBackdrop:'Plain studio backdrop'}));
   return json(500,{error:{code:'server_error'}});
  }
  if(/\/v1\/responses\/[^/]+\/cancel$/.test(c.path))return json(200,{id:c.path.split('/')[3],status:'cancelled'});
  if(c.method==='GET'&&/\/v1\/responses\//.test(c.path))return answers.retrieve?.(c)??json(200,{id:c.path.split('/')[3],status:'in_progress',output:[]});
  if(c.method==='GET'&&c.path==='/v1/models')return answers.models?answers.models(c):json(200,{data:[]});
  if(/\/v1\/images\//.test(c.path)){const n=sent.image++;posts.push('image');const custom=answers.image?.(n,c);if(custom!==undefined)return custom;return json(200,{created:1,data:[{b64_json:art.toString('base64')}],usage:IMAGE_USAGE});}
  return json(404,{error:{code:'not_found'}});
 };
 t.after(()=>{global.fetch=offline;stopClock();});
 const runtime={root,store,config,readCarouselPlan:async()=>null,checklistOcr:scenario.ocr||(async()=>({status:'measured',rows:[]})),labelOcr:scenario.labelOcr||(async()=>({status:'measured',rows:[]})),
  provider:{reason:async(request,budget)=>{const k=request.contextKind==='lean-planning'?'planning':request.contextKind==='lean-review'?'review':request.contextKind==='lean-correction'?'correction':request.contextKind==='lean-reference'?'reference':'other';captured[k]=request;return real.reason(request,budget);},generate:(request,budget)=>real.generate(request,budget),checkAccess:budget=>real.checkAccess(budget)}};
 runtime.activity=new (R('lib/creative-ai/workflow-producer').ActivityLedger)(path.join(root,'output/creative-ai/activity'));runtime.eventQueues=new Map();
 const proto=R('lib/creative-ai/runtime/engine').CreativeRuntime.prototype;
 for(const key of ['log','beginTask','finishTask','artifact','stage','recordFailure'])runtime[key]=proto[key].bind(runtime);
 await runtime.log(job.id,'job.created','created',{details:{config:{jobId:job.id,assignmentId:job.id,mode:'production',conceptRoutes:intake.conceptRoutes,concepts:intake.conceptRoutes.map(route=>({id:R('lib/creative-ai/creative-director').conceptIdFor({assignmentId:job.id},route),route})),placements:selection.map(s=>({id:s.id,label:s.description.name}))}}});
 const plan=async()=>flow.plan(runtime,job.id,{...context,job:await store.read(job.id),budget:store.budget(job.id),phase:'planning'});
 const generate=async()=>R('lib/creative-ai/runtime/stage-handoff').generate(runtime,job.id);
 const cont=async()=>store.update(job.id,j=>{j.continuations=[...(j.continuations||[]),{at:new Date().toISOString(),fromStatus:j.status,mode:'same-job-checkpoints'}];j.status='running';return j;});
 return {root,store,job,id:job.id,context,runtime,sent,posts,captured,plan,generate,cont,real,art,config};
}
module.exports={fixture,planFor,json,completed,plain503,TIMEOUT,startClock,stopClock,USAGE,IMAGE_USAGE,kindOf};
