'use strict';
function classify(status,json){const e=json?.error,code=e?.code||e?.type||'',message=e?.message||'';const creditsExhausted=[400,402,429].includes(status)&&(/^(insufficient_quota|billing_hard_limit_reached|billing_not_active)$/.test(code)||/no credits remaining|insufficient credits|billing hard limit|exceeded your current quota/i.test(message));return {creditsExhausted,retryable:!creditsExhausted&&[429,500,502,503,504].includes(status)&&!!e};}
// A background response that was accepted and then failed for lack of credits (QA 30 Nov 2026, DEF-359: hosted, 28 projects
// failed with "The provider could not complete this agent response" after the account ran out of credits). The error object
// inside the response carries the same codes as an HTTP refusal.
function failedResponse(json){return json?.status==='failed'&&!!json.error&&classify(429,{error:json.error}).creditsExhausted;}
// providerErrorCode (a fixed provider code such as insufficient_quota, never the message) lets the account state record why.
function error(code){return Object.assign(Error('Provider credits are exhausted. Saved work is preserved; further requests for this project are stopped.'),{code:'PROVIDER_CREDITS_EXHAUSTED',retryableReview:false,...(typeof code==='string'&&/^[a-z_]{1,60}$/.test(code)?{providerErrorCode:code}:{})});}
module.exports={classify,failedResponse,error};
