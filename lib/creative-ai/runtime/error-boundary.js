'use strict';
// Error paths must tolerate arbitrary thrown values and an already-started reply.
function normalize(value){
 if(value instanceof Error&&typeof value.message==='string')return value;
 const error=new Error(typeof value==='string'?value:'Unable to complete this operation.');
 if(value&&typeof value==='object')for(const key of ['code','status'])if(['string','number'].includes(typeof value[key]))error[key]=value[key];
 return error;
}
// What the browser may see (QA 30 Nov 2026, DEF-004 / DEF-015). Before, every Studio failure became 400 "CA-101", even
// 403, 404 and 413, and the failure's own text reached the page: a programming error ("Cannot read properties of
// undefined (reading 'map')") or a file error with the server's absolute path ("ENOENT: no such file or directory, open
// '/…/output/creative-ai/…'", about 80 routes).
// - A status the code set on purpose (fail(message, status)) is kept, with its sentence.
// - A plain Error('sentence') is how this codebase words a correction for people: 400 with that sentence.
// - Anything else is unexpected (a built-in TypeError/RangeError/…, a library's own error class, a file-system error, a
//   sentence that names a file path or reads like a stack trace): 500 (404 for a missing file, 507 for a full disk) with
//   a fixed plain sentence. The real reason stays on the server (incident record and reference).
const PROGRAMMING=new Set(['TypeError','ReferenceError','RangeError','SyntaxError','EvalError','URIError','AggregateError']);
const SYSTEM_CODE=/^E[A-Z0-9_]{2,}$/;
// An absolute file path (POSIX or Windows) or file: URL: under a usual server root, or three or more folders deep.
// Web addresses ("https://…/products/x") and Studio routes ("/creative-ai/…") are not paths.
const PATH=/(?<![\w:/.~%-])\/(?!\/)(?:(?:Users|home|var|private|tmp|app|workspace|srv|opt|root|mnt|Volumes|etc|usr|data|run)\/[^\s'"`)]+|(?!(?:creative-ai|admin|dossiers)\/)[\w.@+-]+\/[\w.@+-]+\/[^\s'"`)]+)|\b[A-Za-z]:\\[^\s'"`]+|\bfile:\/\//;
const INTERNAL=/Cannot (?:read|set) propert|is not (?:a function|defined|iterable|a constructor)|Unexpected (?:token|end of JSON)|Maximum call stack|\bat (?:async )?[\w.$<>[\] ]+ \([^)]*:\d+:\d+\)|\b(?:ENOENT|EACCES|EPERM|EISDIR|ENOTDIR|EMFILE|ENOSPC|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE)\b/;
const SENTENCES={
 400:'This request could not be completed. Check the details and try again.',
 403:'You don’t have access to this action.',
 404:'This project or file could not be found.',
 413:'This request is too large. Choose a smaller file or shorter text.',
 500:'Something went wrong on our side, so this action did not finish. Your saved work is unchanged.',
 507:'There is not enough disk space to complete this action. Free some space and try again. Your saved artwork remains available.'
};
const sentence=status=>SENTENCES[status]||(status>=500?SENTENCES[500]:SENTENCES[400]);
function unexpected(e){
 const code=typeof e.code==='string'?e.code:'';
 const system=SYSTEM_CODE.test(code)&&(e.syscall!==undefined||e.errno!==undefined||e.message.startsWith(code));
 const foreign=e.constructor!==Error||PROGRAMMING.has(e.name);
 return system||foreign||PATH.test(e.message)||INTERNAL.test(e.message);
}
// plain: the status of an unlabelled Error (400 in the Studio, where Error('sentence') is a correction; the console words
// every correction with fail(), so 500 there). unauthorized: false inside the Studio handler, where a 401 can only come
// from a provider or library, never from this browser's own sign-in (which the access guard answers first).
function publicError(value,{plain=400,unauthorized=true}={}){
 const e=normalize(value),code=typeof e.code==='string'?e.code:'';
 let status=Number.isInteger(e.status)&&e.status>=400&&e.status<=599?e.status:null;
 if(status===401&&!unauthorized)status=500;
 const odd=unexpected(e);
 if(!status)status=code==='ENOENT'?404:code==='ENOSPC'?507:odd?500:plain;
 const hidden=odd||code==='ENOSPC'||(!Number.isInteger(e.status)&&status>=500)||(status===500&&!unauthorized&&e.status===401);
 return {status,message:hidden?sentence(status):e.message.slice(0,800),internal:hidden,error:e};
}
function send(res,value,{status,body,root,route,method}={}){
 if(res.destroyed||res.writableEnded)return;
 if(res.headersSent){res.destroy();return;}
 const shown=publicError(value),code=Number.isInteger(status)&&status>=400&&status<=599?status:shown.status;
 // With a workspace root (server.js): an unexpected failure gets an incident record and reference; a refusal gets its
 // code only (no file is written for it).
 let support={};
 if(root)support=code>=500?require('./client-error-codes').record(root,shown.error,{status:code,route:route||'server',method:method||'unknown'}):{clientCode:require('./client-error-codes').classify(shown.error,code,route||'',method||'GET')};
 try{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body||{...support,error:shown.message,...(shown.error.code==='PRODUCT_CHANGE_CONFIRM'?{code:shown.error.code}:{})}));}catch{try{res.destroy();}catch{}}
}
module.exports={normalize,send,publicError,SENTENCES};
