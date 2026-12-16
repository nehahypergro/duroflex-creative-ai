const assert=require('node:assert/strict');
require('node:test')('Selected projects show the correct slides, artwork and separate history for both brands',{timeout:90000},async()=>{
const f=await require('./helpers/intake-preview.cjs').createPreview();
const browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true});
try{
 const p=await browser.newPage();p.on('pageerror',e=>console.error(e.message));p.setDefaultTimeout(6500);
 for(const [i,b] of f.brands.entries()){
 const url=f.url+'?brand='+b.id;
 await p.setViewportSize({width:i?390:1440,height:930});
 await p.goto(url+'#projects');
 const cards=p.locator('selected-projects:not([compact]) button');
 await cards.first().waitFor();
 assert.equal(await cards.count(),i?8:22);
 let count=0;
 for(let j=0;j<await cards.count();j++){
 await cards.nth(j).click();
 const d=p.locator('.selected-detail');
 await d.waitFor();assert.ok((await d.locator('p').innerText()).length>25);
 assert.ok((await d.locator('small').innerText()).endsWith(String((i?39:10)+j)));
 count+=await d.locator('img').evaluateAll(async imgs=>{await Promise.all(imgs.map(x=>x.decode()));return imgs.length});
 await d.locator('button').click();
 }
 assert.equal(count,i?8:27);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await p.locator('[data-selected-tab=history]').click();await p.locator('#projectSearch').waitFor();
 await p.goto(url+'#home');await p.locator('selected-projects[compact] button').first().waitFor();
 const res=await p.request.get(new URL('/creative-ai/api/brands/'+b.id+'/selected-projects/'+(i?'10':'39')+'-0.webp',url).href);assert.equal(res.status(),404);
 console.log(b.name,count,'verified');
 }
}finally{await browser.close();f.server.close()}
});
