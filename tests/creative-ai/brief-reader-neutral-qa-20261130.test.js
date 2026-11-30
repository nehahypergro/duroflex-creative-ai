'use strict';
// QA 30 Nov 2026 (group C), DEF-260 (S3): the shared brief-reader instructions used a Sleepyhead product ("Sofa Bubbles") as
// the example for the "ask" field, so every Duroflex brief reading carried another brand's product (AGENTS.md: never carry
// one brand's knowledge into the other). The example is now a neutral, made-up product. The test checks the instructions for
// both brands against product names from both brands' product libraries (the saved library when this checkout has one, plus
// the products named in AGENTS.md). No paid calls. Failing before the fix.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {instructions}=require('../../lib/creative-ai/runtime/brief-reader');
const KNOWN=['Sofa Bubbles','Sofa Drip','Sofa Drip Pro','Sofa Kiki','Sofa Yolo','Sofa Bae','Sofa Bite','Napster','Napster Mini','Recliner RX6','Duropedic Airboost','Airboost','Airboost Duo Topper','Quboid','Cresendo','Cocoon','Octave','Spine Contour','Posture Perfect','Prana','LiveIn','Back Magic','Strength Plus','Tatva','Wave Kinect','Avalon','Duro Safe','BodyIQ','Energise'];
function libraryNames(){
 const root=path.resolve(__dirname,'../../output/creative-ai/brands'),out=[];
 for(const brand of fs.existsSync(root)?fs.readdirSync(root):[]){const dir=path.join(root,brand,'products');if(!fs.existsSync(dir))continue;
  for(const p of fs.readdirSync(dir)){try{const name=JSON.parse(fs.readFileSync(path.join(dir,p,'profile.json'),'utf8')).name;if(typeof name==='string')out.push(name);}catch{}}}
 return out;
}
// The product's own name words: before " - ", " | ", "(" or ","; two words or more (single words such as "Original" or "Flip"
// are ordinary English and are not treated as product names here).
const shortNames=names=>[...new Set(names.map(n=>n.split(/ - | \| |\(|,/)[0].replace(/\s+/g,' ').trim()).filter(n=>n.split(' ').length>=2))];
for(const brand of ['Duroflex','Sleepyhead'])test(brand+': the shared brief-reader instructions name no product of either brand',()=>{
 const text=instructions(brand).toLowerCase(),names=[...new Set([...KNOWN,...shortNames(libraryNames())])];
 const found=names.filter(n=>new RegExp('\\b'+n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b').test(text));
 assert.deepEqual(found,[],'product names in the shared prompt');
 assert.match(instructions(brand),/for example "Make /,'the ask field still has an example');
});
