'use strict';
// Image retry allowance v1 (QA 30 Nov 2026, DEF-277; pinned on new lean jobs as imageRetryVersion 1, runtime/provider.js).
// A job's image allowance (budget.maxImageCalls) is two pictures per page: the drawing and its one correction or redraw. A
// complete 429/5xx answer from the image service still counted as one of them, so the 8 Nov "one separately budgeted
// retry" was refused ("Image call limit reached") for corrections, redraws, edge fit and AI edits, and an original that
// needed its retry used up the page's only correction (whose paid diagnosis then ran for nothing).
// Before the next attempt is sent, each such failed request gives its allowance back exactly once (recorded per failed
// request key in budget.imageRetryAllowances). The spend reservation limit, the processing window and the request-identity
// rules are unchanged; the number of extra attempts stays bounded by the retry rules (one retry per request, and a fresh
// request only after an explicit Continue).
function wrap(store,id,budget){
 if(!budget||typeof budget.imageRetry==='function')return budget;
 return {...budget,imageRetry:async(failedKey,{status,nextKey}={})=>{
  if(!/^[a-f0-9]{64}$/.test(failedKey||''))throw Error('Invalid image retry identity');
  return store.update(id,j=>{j.budget.imageRetryAllowances??={};if(j.budget.imageRetryAllowances[failedKey])return j;
   // Only a request this job actually reserved can give its allowance back.
   if(!j.budget.imageReservations?.includes(failedKey))throw Error('Image retry allowance needs a reserved request');
   j.budget.imageRetryAllowances[failedKey]={status:Number.isInteger(status)?status:null,...(nextKey?{nextKey}:{}),at:new Date().toISOString()};j.budget.maxImageCalls+=1;return j;});
 }};
}
module.exports={wrap};
