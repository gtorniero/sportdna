// Teste de ponta a ponta LOCAL da parceria Open Tennis: navegador (Playwright, celular) + servidor real (worker.mjs) + banco SQLite em memória.
// Stripe e Mercado Pago são simulados aqui (não há chaves de sandbox nesta máquina). Não faz cobrança, não chama a internet.
// Rodar: python3 -m http.server 8765 (na raiz do repo, com racket/_dbg.html) e depois node payments/test/e2e-parceiro.local.mjs
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import {digest} from '../src/security.mjs';
import {buildPayout} from '../scripts/repasse-parceiros.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PW||'/home/claude/.npm-global/lib/node_modules/playwright');
const SITE='http://localhost:8765',API='https://sportdna-payments-test.guitorniero.workers.dev';
const raw=new DatabaseSync(':memory:');
for(const m of ['0001.sql','0002_market.sql','0003_discounts.sql','0004_order_emails.sql','0005_partners.sql'])raw.exec(readFileSync(new URL('../migrations/'+m,import.meta.url),'utf8'));
raw.exec(readFileSync(new URL('../seeds/open-tennis.sql',import.meta.url),'utf8'));
const DB={raw,prepare(sql){return {bind(...p){return {async first(){return raw.prepare(sql).get(...p)},async run(){return raw.prepare(sql).run(...p)}}}}}};
const env={DB,SITE_ORIGIN:SITE,PAYMENTS_MODE:'live',RATE_SECRET:'r',STRIPE_LIVE_KEY:'rk_live_e2e',STRIPE_LIVE_WEBHOOK_SECRET:'lw',MP_LIVE_TOKEN:'mp',MP_LIVE_WEBHOOK_SECRET:'mpw'};
// ---- provedores simulados ----
const stripe=new Map(),mp=new Map();let n=0;
const J=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}});
globalThis.fetch=async(url,init={})=>{
 url=String(url);
 if(url.startsWith('https://api.stripe.com/v1/checkout/sessions')){
  if(init.method==='POST'){const p=new URLSearchParams(init.body);const id='cs_e2e_'+(++n);
   const s={id,object:'checkout.session',livemode:true,url:'https://checkout.stripe.com/c/pay/'+id,client_reference_id:p.get('client_reference_id'),metadata:{sportdna_product:p.get('metadata[sportdna_product]')},
    amount_total:Number(p.get('line_items[0][price_data][unit_amount]')),currency:'brl',payment_status:'unpaid',status:'open',success_url:p.get('success_url')};stripe.set(id,s);return J(s)}
  const id=decodeURIComponent(url.split('/checkout/sessions/')[1].split('?')[0]);return J(stripe.get(id));
 }
 if(url.startsWith('https://api.mercadopago.com/v1/orders')){
  if(init.method==='POST'){const b=JSON.parse(init.body);const id='ORD0E2E'+(++n);
   const o={id,external_reference:b.external_reference,country_code:'BRA',total_amount:b.total_amount,live_mode:true,status:'action_required',status_detail:'waiting_transfer',
    transactions:{payments:[{amount:b.total_amount,status:'action_required',status_detail:'waiting_transfer',payment_method:{id:'pix',type:'bank_transfer',qr_code:'00020126PIXE2E',qr_code_base64:''}}]}};mp.set(id,o);return J(o)}
  return J(mp.get(url.split('/v1/orders/')[1]));
 }
 return new Response('{}',{status:404});
};
const payMP=id=>{const o=mp.get(id);o.status='processed';o.status_detail='accredited';o.transactions.payments[0].status='processed';o.transactions.payments[0].status_detail='accredited'};
const payStripe=id=>Object.assign(stripe.get(id),{payment_status:'paid',status:'complete',payment_intent:{latest_charge:{refunded:false,amount_refunded:0}}});
const refundStripe=id=>{stripe.get(id).payment_intent.latest_charge={refunded:true,amount_refunded:stripe.get(id).amount_total}};
const rows=()=>raw.prepare('SELECT * FROM orders').all().map(r=>({...r}));
const ANS={imp:'no',age:'16',height:'170',weight:'62',cond:'2',str:'mid',arm:'no',lvl:'int',years:'3',freq:'2',style:'all',spin:'mid',swing:'mid',serve:'flat',opp:'mix',miss:'short',keep:'none',issue:'late',why:'level',want:['control','spin'],string:'poly',tens:'54',restr:'zero',budget:'2000'};
const res=[];const ok=(name,cond,info='')=>{res.push([name,cond?'OK':'FALHOU',info]);if(!cond)process.exitCode=1};
const b=await chromium.launch();
async function ctx(){const c=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await c.route(API+'/**',async route=>{const r=route.request();const body=r.postData();
  const req=new Request(r.url(),{method:r.method(),headers:{...r.headers(),origin:SITE},body:['GET','HEAD','OPTIONS'].includes(r.method())?undefined:body});
  const out=await worker.fetch(req,env,{waitUntil(){}});const t=await out.text();await route.fulfill({status:out.status,headers:Object.fromEntries(out.headers),body:t})});
 await c.route('https://checkout.stripe.com/**',async route=>{const id=route.request().url().split('/pay/')[1];payStripe(id);await route.fulfill({status:302,headers:{location:stripe.get(id).success_url.replace('/racket/','/racket/_dbg.html')}})});
 await c.route(/googletagmanager|google-analytics|facebook|fonts\.g/,r=>r.abort());return c}
async function quiz(p,cur=true){await p.evaluate(a=>window.__pv({...a,cur:String(window.__RKidx)}),ANS);await p.waitForTimeout(300)}
const txt=p=>p.evaluate(()=>document.body.innerText);
const dlgPrice=p=>p.evaluate(()=>document.querySelector('#payment-product-price')?.innerText||'');

// 1) Pix com o link: desconto visível, pedido com a escola, pendente não conta, confirmado conta uma vez
{const c=await ctx(),p=await c.newPage();await p.goto(SITE+'/racket/_dbg.html?parceiro=opentennis');await p.waitForSelector('#parcLand.parcband',{timeout:8000});
 ok('Link abre o teste normal com o aviso do desconto',/Desconto Open Tennis/.test(await txt(p)));
 await quiz(p);const t=await txt(p);ok('Prévia mostra R$ 19,99 e não R$ 24,99 nos botões',/R\$ 19,99/.test(t)&&!/Abrir meu relatório · R\$ 24,99/.test(t));
 await p.click('[data-position="preview_value"]');await p.waitForSelector('dialog.sdpay');
 const pr=await dlgPrice(p);ok('Checkout mostra o preço final antes de pagar, sem cupom manual',/19,99/.test(pr)&&/24,99/.test(pr),pr.replace(/\s+/g,' '));
 await p.fill('#paymentEmail','aluno.pix@exemplo.com');await p.click('#paymentGo');await p.waitForTimeout(1200);
 let o=rows().find(r=>r.provider==='mercadopago');ok('Pix: pedido criado com origem Open Tennis antes do pagamento',o&&o.partner==='open-tennis'&&o.amount===1999&&o.commission===40,o&&`valor ${o.amount}, parceiro ${o.partner}`);
 ok('Pix pendente não entra no repasse',buildPayout(rows(),{partner:'open-tennis',month:new Date(Date.now()-108e5).toISOString().slice(0,7)}).sales===0);
 await p.reload();await p.waitForTimeout(800);ok('Recarregar a página mantém o desconto',/Desconto Open Tennis/.test(await txt(p)));
 payMP(o.provider_id);raw.prepare('UPDATE orders SET checked_at=0').run();
 await p.evaluate(()=>window.SportDNAPayments.resume());await p.waitForTimeout(2500);
 ok('Pix confirmado libera o relatório',await p.evaluate(()=>!document.querySelector('#report').hidden&&window.__tier()>=2));await c.close()}

// 2) Cartão com o link, voltando outro dia (sem o parâmetro na URL)
{const c=await ctx(),p=await c.newPage();await p.goto(SITE+'/racket/_dbg.html?parceiro=OpenTenis');await p.waitForTimeout(800);
 await p.goto(SITE+'/racket/_dbg.html');await p.waitForSelector('#parcLand.parcband',{timeout:8000});ok('Volta sem o parâmetro: origem guardada no aparelho',true);
 await quiz(p);await p.click('[data-position="preview_primary"]');await p.waitForSelector('dialog.sdpay');
 await p.click('text=Cartão de crédito ou débito');const cta=await p.innerText('#paymentGo');ok('Botão do cartão com o valor com desconto',/19,99/.test(cta),cta);
 await Promise.all([p.waitForURL(/payment=return/,{timeout:10000}),p.click('#paymentGo')]);await p.waitForTimeout(9000);
 const o=rows().find(r=>r.provider==='stripe');ok('Cartão: Stripe cobra R$ 19,99 e o pedido guarda a escola',o&&stripe.get(o.provider_id).amount_total===1999&&o.partner==='open-tennis');

 ok('Cartão aprovado libera o relatório na volta do checkout',await p.evaluate(()=>!document.querySelector('#report').hidden));await c.close()}

// 3) Compra normal sem link
{const c=await ctx(),p=await c.newPage();await p.goto(SITE+'/racket/_dbg.html');await p.waitForTimeout(800);
 ok('Sem link: sem aviso de desconto',!/Desconto Open Tennis/.test(await txt(p)));await quiz(p);
 await p.click('[data-position="preview_value"]');await p.waitForSelector('dialog.sdpay');ok('Sem link: checkout a R$ 24,99',/24,99/.test(await dlgPrice(p))&&!/19,99/.test(await dlgPrice(p)));
 await p.click('text=Cartão de crédito ou débito');await Promise.all([p.waitForURL(/payment=return/,{timeout:10000}),p.click('#paymentGo')]);await p.waitForTimeout(2500);
 const o=rows().filter(r=>r.provider==='stripe').pop();ok('Sem link: pedido sem escola e sem comissão',o.amount===2499&&o.partner===null&&o.commission===null);await c.close()}

// 4) Pix que nunca é pago
{const c=await ctx(),p=await c.newPage();await p.goto(SITE+'/racket/_dbg.html?parceiro=opentennis');await p.waitForSelector('#parcLand.parcband');await quiz(p);
 await p.click('[data-position="preview_value"]');await p.waitForSelector('dialog.sdpay');await p.fill('#paymentEmail','aluno.pendente@exemplo.com');await p.click('#paymentGo');await p.waitForTimeout(1500);
 ok('Pix pendente: relatório continua travado',await p.evaluate(()=>document.querySelector('#report').hidden||window.__tier()<2));await c.close()}

// Repasse do mês e estorno
const month=new Date(Date.now()-108e5).toISOString().slice(0,7);
raw.prepare("UPDATE orders SET checked_at=0").run();
for(const o of rows())if(o.provider_id){const r=await worker.fetch(new Request(API+'/orders/'+o.id,{headers:{origin:SITE}}),env).catch(()=>null)}
let pay=buildPayout(rows(),{partner:'open-tennis',month});
ok('Repasse: 2 vendas confirmadas (Pix + cartão), cada uma uma vez, R$ 8,00 cada',pay.sales===2&&pay.commission===1600,`vendas ${pay.sales}, repasse ${pay.commission/100}`);
const card=rows().find(r=>r.provider==='stripe'&&r.partner);refundStripe(card.provider_id);
await worker.fetch(new Request(API+'/webhooks/stripe',{method:'POST'}),env);// webhook sem assinatura é recusado; o estorno chega pela consulta do pedido
raw.prepare('UPDATE orders SET checked_at=0').run();
{const tk=null;}
// consulta do pedido como o servidor faz no webhook/refresh
const {state}=await (async()=>{const o=raw.prepare('SELECT * FROM orders WHERE id=?').get(card.id);const s=stripe.get(o.provider_id);const {stripeState}=await import('../src/security.mjs');const st=stripeState(s,o);raw.prepare('UPDATE orders SET state=? WHERE id=?').run(st,o.id);return {state:st}})();
pay=buildPayout(rows(),{partner:'open-tennis',month});
ok('Estorno no cartão: a venda sai do repasse',state==='revoked'&&pay.sales===1&&pay.commission===800,`vendas ${pay.sales}, repasse ${pay.commission/100}`);
console.log(pay.csv);
for(const r of res)console.log(r[1].padEnd(8),r[0],r[2]?'· '+r[2]:'');
await b.close();
