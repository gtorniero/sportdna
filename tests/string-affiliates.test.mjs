import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const js=fs.readFileSync('racket/cordas-afiliados.js','utf8'),data=JSON.parse(fs.readFileSync('racket/cordas-ofertas.json','utf8'));
function run(lang='pt-BR',intl=false,now=Date.now(),source=js){const c={window:{RK_INTL:intl},document:{documentElement:{lang}},Date:class extends Date{static now(){return now}}};vm.createContext(c);vm.runInContext(source,c);return c.window.SportDNAStringOffers;}
test('38 exact models with official links and disclosure',()=>{assert.equal(data.offers.length,38);assert.equal(new Set(data.offers.map(x=>x.model)).size,38);for(const o of data.offers){const h=run().card(o.model);assert.ok(h.includes(o.affiliateUrl));assert.ok(h.includes('sponsored noopener noreferrer'));assert.ok(h.includes('Publicidade'));assert.ok(h.includes(o.id));}});
test('unmapped and international offers stay hidden',()=>{assert.equal(run().card('Luxilon Big Banger Original'),'');for(const o of data.offers){assert.equal(run('en').card(o.model),'');assert.equal(run('pt-BR',true).card(o.model),'');}});
test('only PT integrates string offers',()=>{assert.ok(fs.readFileSync('racket/index.html','utf8').includes('/racket/cordas-afiliados.js'));assert.ok(!fs.readFileSync('en/racket/index.html','utf8').includes('/racket/cordas-afiliados.js'));});


test('all string buttons retain their exact official href after 9 days, one year and ten years',()=>{
 for(const days of [9,365,3650])for(const o of data.offers){
  const h=run('pt-BR',false,Date.parse(o.checkedAt)+days*86400000).card(o.model);
  assert(h.includes('href="'+o.affiliateUrl+'"'),o.model+' at '+days+' days');
  assert(!h.includes('href="'+o.productUrl+'"'));
 }
});
test('runtime string offers exactly match the maintained offer dataset',()=>{
 const embedded=JSON.parse(js.match(/const offers=(\[.*\]);/)[1]);
 assert.deepEqual(embedded,data.offers);
 for(const o of data.offers){assert.match(o.id,/^MLB[0-9]+$/);assert.match(o.affiliateUrl,/^https:\/\/meli\.la\/[A-Za-z0-9]+$/);}
});
test('inactive, unsafe, invalid or future-dated string offers remain hidden',()=>{
 const o=data.offers[0],now=Date.now();
 for(const patch of [
  ...['pending','unavailable','needs_review','not_verified'].map(status=>({status})),
  {affiliateUrl:'https://meli.la.evil.test/x'},{affiliateUrl:'javascript:alert(1)'},
  {affiliateUrl:'https://meli.la/x?changed=1'},{affiliateUrl:'https://user@meli.la/x'},
  {affiliateUrl:o.productUrl},{checkedAt:'invalid'},{checkedAt:'2999-01-01'}
 ]){
  const source=js.replace(/const offers=\[.*\];/,'const offers='+JSON.stringify([{...o,...patch}])+';');
  assert.equal(run('pt-BR',false,now,source).card(o.model),'',JSON.stringify(patch));
 }
});
