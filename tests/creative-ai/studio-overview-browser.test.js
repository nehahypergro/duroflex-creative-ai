'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('Studio overview loads both catalogues and preserves the active library', {timeout:90000},async()=>{
 const f=await require('./helpers/intake-preview.cjs').createPreview();
 const browser=await require('playwright-core').chromium.launch({executablePath:require('../browser-path.cjs')(),headless:true});
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 try{
  for(const [i,b] of f.brands.entries()){
   await page.setViewportSize({width:i?390:1440,height:960});
   await page.goto(f.url+'?brand='+b.id);
   await page.waitForFunction(()=>document.querySelector('[data-sku-overview]')?.innerText.includes('·'),null,{timeout:15000});
   const totals=f.brands.map(brand=>require('../../public/creative-ai/studio-model').variantCount(f.products[brand.id]));
   const overview=await page.locator('.studio-overview').innerText();
   console.log(overview);
   assert.ok(overview.includes(String(totals[0]+totals[1])));
   assert.match(overview,/500\+/);
   assert.match(overview,/72%/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await page.screenshot({path:'work/overview-'+i+'.png'});
   await page.locator('.studio-overview [data-action=asset-picker]').click();
   await page.locator('#assetPickerGrid .calibration-tag').first().waitFor({timeout:4000});
   for(const id of ['blog-hero','email-banner']){
    assert.equal(await page.locator('#assetPickerGrid [data-card="'+id+'"] .live-tag').innerText(),'Live');
   }
   await page.locator('[data-action=picker-tab][data-division=retail]').click();
   await page.screenshot({path:'work/overview-picker-'+i+'.png'});
   await page.goto(f.url+'?brand='+b.id+'#library/products');
   await page.locator('.product-result-count').waitFor({timeout:5000});
   assert.match(await page.locator('.studio-overview').innerText(),/72%/);
   assert.ok((await page.locator('.product-result-count').innerText()).includes(totals[i]+' SKUs'));
  }
  const isolated=await browser.newPage();
  const jobs=f.brands.map((b,i)=>({
    id:'overview-'+i,brandId:b.id,status:'finished',createdAt:'2026-12-15T00:00:00Z',
    intake:{campaignName:b.name+' test'},placements:[{id:'post',name:'Instagram Post',dimensions:{width:1080,height:1080}}],
    results:[{placementId:'post',route:'continuity',ready:true,status:'available',imageUrl:'/creative-ai/api/jobs/overview-'+i+'/files/example.png'}]
  }));
  await isolated.route('**/creative-ai/api/jobs**',route=>{
    const u=new URL(route.request().url()),brandId=u.searchParams.get('brandId');
    if(u.pathname.endsWith('.png'))return route.fulfill({path:'public/creative-ai/hypergro-icon.png'});
    return route.fulfill({json:u.searchParams.has('include')?{version:1,brandId,projects:jobs.filter(j=>j.brandId===brandId)}:jobs});
  });
  for(const [i,b] of f.brands.entries()){
    await isolated.goto(f.url+'?brand='+b.id);
    const link=isolated.locator('.overview-art a');
    await link.waitFor({timeout:5000});
    assert.equal(await link.getAttribute('href'),'#review/overview-'+i+'/0/0');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>f.server.close(r));}
});
