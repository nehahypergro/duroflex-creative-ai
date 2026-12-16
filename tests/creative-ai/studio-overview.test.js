'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const M=require('../../public/creative-ai/studio-model');
test('count every SKU once, including unavailable variants and single products',()=>{
 const rows=[{sku:'parent',variants:[{sku:'A'},{sku:'B',available:false},{sku:' A '}]},{sku:'C'},{variants:[{id:'4'},{id:'4'}]}];
 assert.equal(M.variantCount(rows),4);
 assert.equal(M.variantCount([]),0);
});
test('review statuses distinguish live, calibration and planning without disabling formats',()=>{
 const status=id=>M.formatStage(M.assetCard(id));
 assert.equal(status('instagram-post'),'Live');
 for(const id of ['email-banner','blog-hero'])assert.equal(status(id),'Live');
 for(const id of ['email-product-block','blog-link-preview','infographic'])assert.equal(status(id),'In calibration');
 for(const preset of ['Email hero','Email header / banner'])assert.equal(M.formatStage({presetKind:'email',preset}),'Live');
 assert.equal(M.formatStage({presetKind:'email',preset:'Custom email image'}),'In calibration');
 assert.equal(M.formatStage({id:'blog-hero',planningOnly:true}),'Planning only');
 assert.equal(status('google-business-post'),'In calibration');
 assert.equal(status('catalogue'),'Planning only');
 assert.equal(M.formatStage({group:'retail',preset:'standee'}),'In calibration');
 assert.equal(M.assetCard('email-banner').status,'ready');
});
