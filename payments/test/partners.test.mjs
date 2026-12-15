// Parceria Open Tennis: link com cupom automático (20%), origem gravada no pedido e repasse mensal de 40%. Banco em memória; provedores simulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {digest} from '../src/security.mjs';
import worker from '../src/worker.mjs';
import {buildPayout,monthRange} from '../scripts/repasse-parceiros.mjs';
const origin='https://sportdna.com.br';
function database(migs=['0001.sql','0002_market.sql','0003_discounts.sql','0004_order_emails.sql','0005_partners.sql']){
 const db=new DatabaseSync(':memory:');for(const m of migs)db.exec(readFileSync(new URL('../migrations/'+m,import.meta.url),'utf8'));
 return {raw:db,prepare(sql){return {bind(...p){return {async first(){return db.prepare(sql).get(...p)},async run(){return db.prepare(sql).run(...p)}}}}}};
}
async function env(opts={}){
 const DB=database(opts.migs);
 if(!opts.migs)DB.raw.exec(readFileSync(new URL('../seeds/open-tennis.sql',import.meta.url),'utf8'));
 DB.raw.prepare('INSERT INTO discount_codes(hash,code,percent,products,active,expires,created) VALUES (?,?,?,?,?,?,?)').run(await digest('sportdna-coupon:ARBO50'),'ARBO50',50,'["racket-report"]',1,null,Date.now());
 return {DB,SITE_ORIGIN:origin,PAYMENTS_MODE:'live',RATE_SECRET:'r',STRIPE_LIVE_KEY:'rk_live_unit',STRIPE_LIVE_WEBHOOK_SECRET:'lw',MP_LIVE_TOKEN:'mp-live',MP_LIVE_WEBHOOK_SECRET:'mpw'};
}
const req=(path,body,token)=>new Request('https://api.example'+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
const ids=['9a1f7685-15e9-42b9-8074-6f13b94597ab','1b2c3d4e-15e9-42b9-8074-6f13b94597ab','2b2c3d4e-15e9-42b9-8074-6f13b94597ab'];
const tok=c=>c.repeat(64);
const mock=fn=>{const old=globalThis.fetch;globalThis.fetch=fn;return ()=>{globalThis.fetch=old}};
const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
const row=(e,id)=>({...e.DB.raw.prepare('SELECT * FROM orders WHERE id=?').get(id)});
const month=new Date(Date.now()-3*3600e3).toISOString().slice(0,7);

test('link check: OPENTENNIS gives R$ 19,99 and identifies the school',async()=>{
 const e=await env();const r=await worker.fetch(req('/coupons/check',{product:'racket-report',coupon:'opentennis'}),e);assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{product:'racket-report',code:'OPENTENNIS',percent:20,amount:1999,currency:'BRL',partner:'open-tennis'});
 assert.equal((await worker.fetch(req('/coupons/check',{product:'surf-report',coupon:'OPENTENNIS'}),e)).status,404);
});
test('card: the order keeps the school before Stripe is called; paid sale counts once with R$ 8,00',async()=>{
 const e=await env();let sent,seenRow;
 let restore=mock(async(url,init)=>{seenRow=row(e,ids[0]);sent=new URLSearchParams(init.body);return json({id:'cs_ot',livemode:true,url:'https://checkout.stripe.com/c/pay/cs_ot'})});
 try{
  const o=await (await worker.fetch(req('/orders',{id:ids[0],token:tok('a'),product:'racket-report',provider:'stripe',coupon:'OPENTENNIS'}),e)).json();
  assert.equal(o.amount,1999);assert.equal(sent.get('line_items[0][price_data][unit_amount]'),'1999');
  assert.equal(seenRow.partner,'open-tennis');assert.equal(seenRow.commission,40);assert.equal(seenRow.amount,1999);
  // recarregar a página e pedir de novo: mesmo pedido, sem segunda cobrança
  const again=await worker.fetch(req('/orders',{id:ids[0],token:tok('a'),product:'racket-report',provider:'stripe',coupon:'OPENTENNIS'}),e);assert.equal(again.status,200);
  assert.equal(e.DB.raw.prepare('SELECT count(*) n FROM orders').get().n,1);
 }finally{restore()}
 const paid={id:'cs_ot',client_reference_id:ids[0],metadata:{sportdna_product:'racket-report'},amount_total:1999,currency:'brl',livemode:true,payment_status:'paid',status:'complete'};
 e.DB.raw.prepare('UPDATE orders SET checked_at=0 WHERE id=?').run(ids[0]);
 restore=mock(async()=>json(paid));
 try{assert.equal((await (await worker.fetch(req('/orders/'+ids[0],null,tok('a')),e)).json()).state,'paid')}finally{restore()}
 const p=buildPayout([row(e,ids[0]),row(e,ids[0])],{partner:'open-tennis',month});
 assert.equal(p.sales,1);assert.equal(p.commission,800);assert.match(p.csv,/venda;.*;cartao;cs_ot;19,99;20;40;8,00/);assert.match(p.csv,/total_mes;.*;19,99;;;8,00/);
});
test('Pix: pending does not count; confirmed later counts; refund removes it',async()=>{
 const e=await env();let body;
 let restore=mock(async(url,init)=>{body=JSON.parse(init.body);return json({id:'ORD01OT',live_mode:true,transactions:{payments:[{payment_method:{qr_code:'pix'}}]}})});
 try{assert.equal((await worker.fetch(req('/orders',{id:ids[1],token:tok('b'),product:'racket-report',provider:'mercadopago',email:'aluno@x.co',coupon:'OPENTENNIS'}),e)).status,200)}finally{restore()}
 assert.equal(body.total_amount,'19.99');assert.equal(row(e,ids[1]).partner,'open-tennis');
 assert.equal(buildPayout([row(e,ids[1])],{partner:'open-tennis',month}).sales,0,'pendente não entra');
 const mp=(status,pstatus)=>({id:'ORD01OT',external_reference:ids[1],country_code:'BRA',total_amount:'19.99',live_mode:true,status,status_detail:status==='processed'?'accredited':'x',transactions:{payments:[{amount:'19.99',status:pstatus,status_detail:pstatus==='processed'?'accredited':'x',payment_method:{id:'pix'}}]}});
 restore=mock(async()=>json(mp('processed','processed')));
 try{assert.equal((await (await worker.fetch(req('/orders/'+ids[1],null,tok('b')),e)).json()).state,'paid')}finally{restore()}
 assert.equal(buildPayout([row(e,ids[1])],{partner:'open-tennis',month}).commission,800);
 e.DB.raw.prepare('UPDATE orders SET checked_at=0 WHERE id=?').run(ids[1]);
 restore=mock(async()=>json(mp('refunded','refunded')));
 try{assert.equal((await (await worker.fetch(req('/orders/'+ids[1],null,tok('b')),e)).json()).state,'revoked')}finally{restore()}
 assert.equal(buildPayout([row(e,ids[1])],{partner:'open-tennis',month}).sales,0,'estornado não entra');
 // estorno de venda de mês anterior aparece para descontar
 const prev=monthRange(month).start-86400e3;e.DB.raw.prepare('UPDATE orders SET created_at=? WHERE id=?').run(prev,ids[1]);
 const p=buildPayout([row(e,ids[1])],{partner:'open-tennis',month});assert.equal(p.lateRefunds,1);assert.match(p.csv,/estorno_mes_anterior;.*;-8,00/);
});
test('normal purchase without the link: full price, no school, no commission',async()=>{
 const e=await env();const restore=mock(async()=>json({id:'cs_n',livemode:true,url:'https://checkout.stripe.com/c/pay/cs_n'}));
 try{const o=await (await worker.fetch(req('/orders',{id:ids[2],token:tok('c'),product:'racket-report',provider:'stripe'}),e)).json();assert.equal(o.amount,2499)}finally{restore()}
 const r=row(e,ids[2]);assert.equal(r.partner,null);assert.equal(r.commission,null);
 e.DB.raw.prepare("UPDATE orders SET state='paid' WHERE id=?").run(ids[2]);
 assert.equal(buildPayout([r],{partner:'open-tennis',month}).sales,0);
});
test('switching to the school coupon on the same order is refused (no silent re-attribution)',async()=>{
 const e=await env();const restore=mock(async()=>json({id:'cs_s',livemode:true,url:'https://checkout.stripe.com/c/pay/cs_s'}));
 try{
  assert.equal((await worker.fetch(req('/orders',{id:ids[2],token:tok('c'),product:'racket-report',provider:'stripe'}),e)).status,200);
  assert.equal((await worker.fetch(req('/orders',{id:ids[2],token:tok('c'),product:'racket-report',provider:'stripe',coupon:'OPENTENNIS'}),e)).status,409);
 }finally{restore()}
});
test('database without migration 0005: existing coupons keep working, without partner',async()=>{
 const e=await env({migs:['0001.sql','0002_market.sql','0003_discounts.sql']});
 const r=await worker.fetch(req('/coupons/check',{product:'racket-report',coupon:'ARBO50'}),e);assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{product:'racket-report',code:'ARBO50',percent:50,amount:1249,currency:'BRL'});
});
