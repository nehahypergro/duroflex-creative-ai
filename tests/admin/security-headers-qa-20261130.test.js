'use strict';
// QA fixes 30 Nov 2026 (group B), DEF-017 / DEF-013 (and DEF-003: the hosted front door is not in this repository, so
// both entry points, server.js and admin-server.js, set these headers themselves).
// Before: Studio pages sent only Content-Type and Cache-Control (no CSP, X-Frame-Options or nosniff), 28 Studio JSON and
// script answers had no nosniff, the session cookie never carried Secure and no answer sent Strict-Transport-Security.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path');
const {start,PASSWORD}=require('./helpers/qa-20261130-server.cjs');
let s,preview;
before(async()=>{[s,preview]=await Promise.all([start({copy:['docs/placements']}),start({studio:false})]);});
after(async()=>{delete process.env.CREATIVE_AI_TRUST_PROXY;await s?.close();await preview?.close();});
const scriptSrc=csp=>(/(?:^|;)\s*script-src ([^;]*)/.exec(csp||'')||[])[1]||'';
const login=(server,headers={})=>fetch(server.base+'/admin/api/login',{method:'POST',headers:{Origin:server.base,'Content-Type':'application/json',...headers},body:JSON.stringify({username:'alice',password:PASSWORD})});

test('DEF-017: Studio pages send a script-src \'self\' policy, no framing and nosniff; inline page scripts are allowed only by their hash',async()=>{
 for(const p of ['/creative-ai/studio.html','/creative-ai/studio','/creative-ai','/creative-ai/test-tracker.html','/creative-ai/placement-guide']){
  const r=await s.request(p),html=await r.text(),csp=r.headers.get('content-security-policy');
  assert.equal(r.status,200,p);assert.ok(csp,p+': has a CSP');
  assert.match(scriptSrc(csp),/^'self'(?: 'sha256-[A-Za-z0-9+/=]+')*$/,p+': scripts only from this site or by exact hash: '+scriptSrc(csp));
  assert.match(csp,/frame-ancestors 'none'/);assert.match(csp,/object-src 'none'/);assert.match(csp,/base-uri 'none'/);
  assert.equal(r.headers.get('x-frame-options'),'DENY',p);assert.equal(r.headers.get('x-content-type-options'),'nosniff',p);
  for(const m of html.matchAll(/<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)){const hash="'sha256-"+crypto.createHash('sha256').update(m[1].replace(/\r\n?/g,'\n')).digest('base64')+"'";assert.ok(scriptSrc(csp).includes(hash),p+': inline script allowed by its hash');}
 }
});

test('DEF-017: Studio JSON, scripts and files carry nosniff and no framing',async()=>{
 for(const p of ['/creative-ai/api/jobs','/creative-ai/api/config','/creative-ai/session.js','/creative-ai/studio.js','/creative-ai/studio.css','/health','/creative-ai/api/jobs/creative-qa-missing']){
  const r=await s.request(p);await r.arrayBuffer();assert.equal(r.headers.get('x-content-type-options'),'nosniff',p+' '+r.status);assert.equal(r.headers.get('x-frame-options'),'DENY',p);
 }
 // Signed-out answers and the console too.
 for(const p of ['/creative-ai/api/jobs','/admin','/admin/api/session']){const r=await s.request(p,{as:null});await r.arrayBuffer();assert.equal(r.headers.get('x-content-type-options'),'nosniff',p);}
});

test('DEF-013: local http keeps a plain cookie and no HSTS; over HTTPS (TLS or a trusted proxy) the cookie is Secure and HSTS is sent, on both entry points',async()=>{
 for(const server of [s,preview]){
  delete process.env.CREATIVE_AI_TRUST_PROXY;
  const local=await login(server);assert.equal(local.status,200);assert.doesNotMatch(local.headers.get('set-cookie'),/;\s*Secure/i);assert.equal(local.headers.get('strict-transport-security'),null);
  // A forwarded-protocol header is ignored unless this server is told it sits behind a trusted proxy.
  const spoofed=await login(server,{'X-Forwarded-Proto':'https'});assert.doesNotMatch(spoofed.headers.get('set-cookie'),/;\s*Secure/i);assert.equal(spoofed.headers.get('strict-transport-security'),null);
  process.env.CREATIVE_AI_TRUST_PROXY='1';
  const hosted=await login(server,{'X-Forwarded-Proto':'https'}),cookie=hosted.headers.get('set-cookie');
  assert.equal(hosted.status,200);assert.match(cookie,/;\s*Secure/i);assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Strict/);
  assert.match(hosted.headers.get('strict-transport-security')||'',/max-age=(\d+)/);assert.ok(Number(/max-age=(\d+)/.exec(hosted.headers.get('strict-transport-security'))[1])>=31536000);
  const page=await fetch(server.base+'/admin',{headers:{'X-Forwarded-Proto':'https'}});await page.arrayBuffer();assert.match(page.headers.get('strict-transport-security')||'',/max-age/);assert.equal(page.headers.get('x-frame-options'),'DENY');assert.equal(page.headers.get('x-content-type-options'),'nosniff');
  const plain=await login(server,{'X-Forwarded-Proto':'http'});assert.doesNotMatch(plain.headers.get('set-cookie'),/;\s*Secure/i);
  const out=await fetch(server.base+'/admin/api/logout',{method:'POST',headers:{Origin:server.base,'Content-Type':'application/json','X-Forwarded-Proto':'https',Cookie:cookie.split(';')[0]},body:'{}'});assert.match(out.headers.get('set-cookie'),/;\s*Secure/i,'sign-out clears the Secure cookie with the same flags');
  delete process.env.CREATIVE_AI_TRUST_PROXY;
 }
});
