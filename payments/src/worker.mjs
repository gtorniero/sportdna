import {probeMeta} from './meta-probe.mjs';
import {bindEmail} from './meta-capi.mjs';
import {runMeta,metaRoute,captureCheckout} from './meta-adapter.mjs';
import {saleMeasurement} from './measurement.mjs';
import {redeemPromo} from './promos.mjs';
import StripeClient from 'stripe';
import {sendReport} from './email.mjs';
import {catalog,currencyOf,marketOk,digest,verifyMP,stripeState,mpState} from './security.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenFormat=/^[0-9a-f]{64}$/;
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
function ready(env,provider) {
 if(!['test','live'].includes(env.PAYMENTS_MODE)) fail(503,'Pagamentos ainda não habilitados.');
 if(!env.DB||!env.RATE_SECRET) fail(503,'Configuração de pagamentos incompleta.');
 if(provider==='stripe'&&(!new RegExp('^[sr]k_'+env.PAYMENTS_MODE+'_').test(env.STRIPE_KEY||'')||!env.STRIPE_WEBHOOK_SECRET)) fail(503,'Stripe indisponível.');
 if(provider==='mercadopago'&&(!env.MP_TOKEN||(env.PAYMENTS_MODE==='test'&&env.MP_TEST_CREDENTIALS_CONFIRMED!=='true')||!env.MP_WEBHOOK_SECRET)) fail(503,'Pix indisponível.');
}
const stripe=env=>new StripeClient(env.STRIPE_KEY,{apiVersion:'2026-09-30.endive',httpClient:StripeClient.createFetchHttpClient(),maxNetworkRetries:1});
async function mp(env,path,body,id) {
 const r=await fetch('https://api.mercadopago.com/v1/orders'+path,{method:body?'POST':'GET',
  headers:{Authorization:'Bearer '+env.MP_TOKEN,'Content-Type':'application/json',...(id?{'X-Idempotency-Key':id}:{})},
  body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});
 if(!r.ok) fail(502,'O Mercado Pago não confirmou a operação. Tente consultar novamente.');
 return r.json();
}
async function readJson(request,limit=4096) {
 if(Number(request.headers.get('content-length')||0)>limit) fail(413,'Solicitação muito grande.');
 const body=await request.text();if(body.length>limit) fail(413,'Solicitação muito grande.');
 try{return JSON.parse(body)}catch{fail(400,'Solicitação inválida.')}
}
async function rate(request,env) {
 const bucket=Math.floor(Date.now()/600000);
 const id=bucket+':'+await digest(env.RATE_SECRET+':'+(request.headers.get('cf-connecting-ip')||'local'));
 const r=await env.DB.prepare('INSERT INTO rate_limits(id,count) VALUES (?,1) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count').bind(id).first();
 if(r.count>10) fail(429,'Aguarde alguns minutos antes de tentar novamente.');
 // Buckets contain salted IP hashes, not the original addresses.
 await env.DB.prepare('DELETE FROM rate_limits WHERE id < ?').bind((bucket-144)+':').run();
}
async function publicOrder(o) {
 const measurement=await saleMeasurement(o);
 return {...(measurement?{measurement}:{}),id:o.id,product:o.product,provider:o.provider,amount:o.amount,currency:currencyOf(o.product).toUpperCase(),mode:o.mode,state:o.state,...(o.discount?{discount:o.discount}:{}),...(o.market?{market:o.market}:{}),
  checkoutUrl:o.checkout_url||null,pixCode:o.pix_code||null,pixImage:o.pix_image||null,...(o.state==='paid'&&Number.isFinite(o.created_at)?{createdAt:o.created_at}:{})};
}
async function refresh(o,env,force=false) {
 if(o.mode!==env.PAYMENTS_MODE) fail(409,'Pedido de outro ambiente.');
 if(!marketOk(o.product,o.market,env.PAYMENTS_MODE==='live')) fail(409,'Product not available.');
 if(o.provider==='promo'){const r=await env.DB.prepare('SELECT email FROM promo_order_emails WHERE order_id=?').bind(o.id).first();return {...o,recipientEmail:r?.email};}
 if(!o.provider_id) return o;
 if(!force&&Date.now()-o.checked_at<5000) return o;
 const value=o.provider==='stripe'?await stripe(env).checkout.sessions.retrieve(o.provider_id,{expand:['payment_intent.latest_charge']}):await mp(env,'/'+encodeURIComponent(o.provider_id));
 const state=o.provider==='stripe'?stripeState(value,o):mpState(value,o);
 if(state==='paid'&&env.META_CAPI_ENABLED==='true'&&env.META_EMAIL_MATCHING==='true'){try{await bindEmail(env.DB,'sportdna',o.id,o.provider==='stripe'?value.customer_details?.email:value.payer?.email)}catch{console.warn('meta_match_capture_failed')}}
 // Always fail closed; a stale paid flag must not survive a mismatched provider response.
 await env.DB.prepare('UPDATE orders SET state=?,checked_at=? WHERE id=?').bind(state,Date.now(),o.id).run();
 let recipientEmail=o.provider==='stripe'?value.customer_details?.email:value.payer?.email;
 if(!recipientEmail&&o.provider==='mercadopago'){try{recipientEmail=(await env.DB.prepare('SELECT email FROM order_emails WHERE order_id=?').bind(o.id).first())?.email}catch{/* tabela ainda não criada */}}
 return {...o,state,recipientEmail};
}
/* Cupom de desconto (ex.: ARBO50, 50% no relatório RACKET DNA). Fica no banco do SPORT DNA, só o hash do código.
   O servidor calcula o valor com desconto (arredondado para baixo) e é esse valor que vai para a Stripe ou o Mercado Pago. */
const couponHash=code=>digest('sportdna-coupon:'+code);
/* Parceria (migrations/0005_partners.sql): o cupom pode ter parceiro e comissão. Se o banco ainda não tiver as colunas, o cupom funciona como antes, sem parceiro. */
async function couponRow(env,hash){
 try{return await env.DB.prepare('SELECT code,percent,products,partner,commission FROM discount_codes WHERE hash=? AND active=1 AND (expires IS NULL OR expires>?)').bind(hash,Date.now()).first()}
 catch{return env.DB.prepare('SELECT code,percent,products FROM discount_codes WHERE hash=? AND active=1 AND (expires IS NULL OR expires>?)').bind(hash,Date.now()).first()}
}
async function findCoupon(env,productId,raw){
 if(raw===undefined||raw===null||raw==='') return null;
 const code=String(raw).trim().toUpperCase();
 if(!/^[A-Z0-9-]{4,40}$/.test(code)) fail(404,'Cupom inválido ou vencido.');
 const c=await couponRow(env,await couponHash(code));
 let products=[];try{products=JSON.parse(c?.products||'[]')}catch{}
 if(!c||!products.includes(productId)||!Number.isInteger(c.percent)||c.percent<1||c.percent>90) fail(404,'Cupom inválido ou vencido.');
 const product=catalog[productId];
 const partner=typeof c.partner==='string'&&/^[a-z0-9-]{2,40}$/.test(c.partner)&&Number.isInteger(c.commission)&&c.commission>=0&&c.commission<=90?{partner:c.partner,commission:c.commission}:{};
 return {code:c.code,percent:c.percent,amount:Math.floor(product.amount*(100-c.percent)/100),...partner};
}
async function checkCoupon(request,env){
 const b=await readJson(request);
 const product=catalog[b.product];if(!product||product.markets) fail(404,'Cupom inválido ou vencido.');
 if(!env.DB||!env.RATE_SECRET) fail(503,'Configuração de pagamentos incompleta.');
 await rate(request,env);
 const c=await findCoupon(env,b.product,b.coupon);if(!c) fail(404,'Cupom inválido ou vencido.');
 return {product:b.product,code:c.code,percent:c.percent,amount:c.amount,currency:currencyOf(b.product).toUpperCase(),...(c.partner?{partner:c.partner}:{})};
}
async function create(request,env) {
 const b=await readJson(request);
 if(b.product==='run-report') fail(409,'O RUN DNA agora é gratuito. Acesse sportdna.com.br/run/ para gerar seu relatório.');
 const product=catalog[b.product];if(!product||!['stripe','mercadopago'].includes(b.provider)||!uuid.test(b.id)||!tokenFormat.test(b.token)) fail(400,'Produto ou pedido inválido.');
 // Inglês: só cartão (Stripe) e só para um país do produto; em live, só os países liberados (beta: US).
 if(product.provider&&b.provider!==product.provider) fail(400,'Payment method not available.');
 if(product.markets&&!product.markets[b.market]) fail(400,'Country not available.');
 if(!marketOk(b.product,b.market,env.PAYMENTS_MODE==='live')) fail(409,'Product not available in this country yet.');
 ready(env,b.provider);await rate(request,env);
 if(b.provider==='mercadopago'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email||'')) fail(400,'Informe seu e-mail para o Pix.');
 const discount=product.markets?null:await findCoupon(env,b.product,b.coupon);
 const amountDue=discount?discount.amount:product.amount;
 await captureCheckout(env,b.id,b.meta);
 const hash=await digest(b.token);
 let existing=await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(b.id).first();
 if(existing) {
  if(existing.token_hash!==hash||existing.product!==b.product||existing.provider!==b.provider||existing.mode!==env.PAYMENTS_MODE||(product.markets&&existing.market!==b.market)||(existing.discount||0)!==(discount?.percent||0)||(existing.partner||null)!==(discount?.partner||null)) fail(409,'Pedido já utilizado.');
  if(existing.provider_id) return publicOrder(await refresh(existing,env));
 } else {
  // A coluna market (migrations/0002_market.sql) só é usada pelo produto internacional; o insert brasileiro é o mesmo de antes.
  if(product.markets) await env.DB.prepare('INSERT INTO orders(id,token_hash,product,provider,amount,mode,market,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(b.id,hash,b.product,b.provider,product.amount,env.PAYMENTS_MODE,b.market,Date.now()).run();
  // Com cupom, o pedido guarda o valor com desconto e o percentual (migrations/0003_discounts.sql); sem cupom, o insert é o de antes.
  // Cupom de parceiro: a origem e a comissão ficam no pedido antes de criar o pagamento (sobrevivem a recarregar a página e à confirmação tardia do Pix).
  else if(discount?.partner) await env.DB.prepare('INSERT INTO orders(id,token_hash,product,provider,amount,mode,discount,partner,commission,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(b.id,hash,b.product,b.provider,amountDue,env.PAYMENTS_MODE,discount.percent,discount.partner,discount.commission,Date.now()).run();
  else if(discount) await env.DB.prepare('INSERT INTO orders(id,token_hash,product,provider,amount,mode,discount,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(b.id,hash,b.product,b.provider,amountDue,env.PAYMENTS_MODE,discount.percent,Date.now()).run();
  else await env.DB.prepare('INSERT INTO orders(id,token_hash,product,provider,amount,mode,created_at) VALUES (?,?,?,?,?,?,?)').bind(b.id,hash,b.product,b.provider,product.amount,env.PAYMENTS_MODE,Date.now()).run();
 }
 // A consulta de pedido do Mercado Pago não devolve o e-mail do pagador: guardamos o e-mail informado no Pix para entregar o relatório.
 if(b.provider==='mercadopago'){await env.DB.prepare('CREATE TABLE IF NOT EXISTS order_emails(order_id TEXT PRIMARY KEY,email TEXT NOT NULL)').bind().run();
  await env.DB.prepare('INSERT OR IGNORE INTO order_emails(order_id,email) VALUES (?,?)').bind(b.id,String(b.email).trim().toLowerCase()).run()}
 let id,url=null,code=null,image=null;
 if(b.provider==='stripe') {
  const path=product.markets?product.markets[b.market]:product.path;
  const s=await stripe(env).checkout.sessions.create({mode:'payment',client_reference_id:b.id,
   metadata:{sportdna_product:b.product,...(product.markets?{sportdna_market:b.market}:{})},integration_identifier:'sportdna_reports_kpvndwqa',
   allowed_payment_method_types:['card'],...(product.markets?{locale:'en'}:{}),
   line_items:[{quantity:1,...(env.PAYMENTS_MODE==='test'&&product.stripeTestPrice&&!discount?{price:product.stripeTestPrice}:{price_data:{currency:currencyOf(b.product),unit_amount:amountDue,product_data:{name:discount?product.name+' (cupom '+discount.code+')':product.name}}})}],
   success_url:`${env.SITE_ORIGIN}/${path}/?payment=return`,cancel_url:`${env.SITE_ORIGIN}/${path}/?payment=cancel`},
   {idempotencyKey:b.id});
  if(s.livemode!==(env.PAYMENTS_MODE==='live')||!s.url?.startsWith('https://checkout.stripe.com/')) fail(502,'Checkout inválido.');
  id=s.id;url=s.url;
 } else {
  const amount=(amountDue/100).toFixed(2);
  const s=await mp(env,'',{type:'online',processing_mode:'automatic',total_amount:amount,external_reference:b.id,
   payer:{email:b.email,...(env.PAYMENTS_MODE==='test'?{first_name:'APRO'}:{})},transactions:{payments:[{amount,payment_method:{id:'pix',type:'bank_transfer'}}]}},b.id);
  if((typeof s.live_mode==='boolean'&&s.live_mode!==(env.PAYMENTS_MODE==='live'))||(env.PAYMENTS_MODE==='live'&&String(s.id).startsWith('ORDTST'))) fail(502,'Ambiente de pagamento inválido.');
  id=s.id;const method=s.transactions?.payments?.[0]?.payment_method;
  code=method?.qr_code||null;image=method?.qr_code_base64||null;
 }
 if(typeof id!=='string'||id.length>128) fail(502,'Pedido não confirmado pelo provedor.');
 await env.DB.prepare('UPDATE orders SET provider_id=?,state=?,checkout_url=?,pix_code=?,pix_image=? WHERE id=?').bind(id,'pending',url,code,image,b.id).run();
 return publicOrder(await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(b.id).first());
}
async function redeem(request,env){
 const b=await readJson(request);
 if(!catalog[b.product]||catalog[b.product].markets||!uuid.test(b.id)||!tokenFormat.test(b.token))fail(400,'Pedido inválido.');
 ready(env,'promo');await rate(request,env);
 await captureCheckout(env,b.id,b.meta);
 const hash=await digest(b.token);
 const existing=await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(b.id).first();
 if(existing){if(existing.token_hash!==hash||existing.product!==b.product||existing.provider!=='promo'||existing.mode!==env.PAYMENTS_MODE)fail(409,'Pedido já utilizado.');return publicOrder(existing);}
 const g=await redeemPromo(env.PROMOS,request,'sportdna',b.product,b.codigo,b.email);
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS promo_order_emails(order_id TEXT PRIMARY KEY,email TEXT NOT NULL,grant_id TEXT NOT NULL)').run();
 await env.DB.batch([
 env.DB.prepare("INSERT INTO orders(id,token_hash,product,provider,amount,mode,state,created_at) VALUES (?,?,?,'promo',0,?,'paid',?)").bind(b.id,hash,b.product,env.PAYMENTS_MODE,Date.now()),
 env.DB.prepare('INSERT INTO promo_order_emails(order_id,email,grant_id) VALUES (?,?,?)').bind(b.id,String(b.email).trim().toLowerCase(),g.id)]);
 return publicOrder(await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(b.id).first());
}
async function status(request,env,id) {
 if(!uuid.test(id)) fail(404,'Pedido não encontrado.');
 const t=(request.headers.get('Authorization')||'').replace(/^Bearer /,'');
 if(!tokenFormat.test(t)) fail(401,'Acesso inválido.');
 const o=await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
 if(!o||o.token_hash!==await digest(t)) fail(404,'Pedido não encontrado.');
 ready(env,o.provider);return publicOrder(await refresh(o,env));
}
async function emailReport(request,env,id) {
 if(!uuid.test(id))fail(404,'Pedido não encontrado.');
 const token=(request.headers.get('Authorization')||'').replace(/^Bearer /,'');
 if(!tokenFormat.test(token))fail(401,'Acesso inválido.');
 const o=await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
 if(!o||o.token_hash!==await digest(token))fail(404,'Pedido não encontrado.');
 ready(env,o.provider);
 const confirmed=await refresh(o,env,true);
 // O PDF vem junto (base64) para chegar como anexo: o navegador do Instagram não deixa baixar arquivos.
 const body=await readJson(request,8000000);
 return sendReport(env,confirmed,body.report,body.pdf,body.resume,token);
}
async function webhook(request,env,provider) {
 ready(env,provider);
 let id;
 if(provider==='stripe') {
  let event;try{event=await stripe(env).webhooks.constructEventAsync(await request.text(),request.headers.get('stripe-signature'),env.STRIPE_WEBHOOK_SECRET,300,StripeClient.createSubtleCryptoProvider())}catch{fail(401,'Assinatura inválida.')}
  if(event.livemode!==(env.PAYMENTS_MODE==='live')) fail(400,'Ambiente inválido.');
  const object=event.data.object;
  if(object.object==='checkout.session') id=object.id;
  else if(['charge.refunded','charge.dispute.created','charge.dispute.closed'].includes(event.type)) {
   const pi=object.payment_intent;
   if(typeof pi!=='string') return {received:true};
   const sessions=await stripe(env).checkout.sessions.list({payment_intent:pi,limit:1});id=sessions.data[0]?.id;
  } else return {received:true};
 } else {
  if(!await verifyMP(request,env.MP_WEBHOOK_SECRET)) fail(401,'Assinatura inválida.');
  const body=await readJson(request),queryId=new URL(request.url).searchParams.get('data.id');
  if(body.type!=='order'||String(body.data?.id).toLowerCase()!==String(queryId||'').toLowerCase()) fail(400,'Notificação inválida.');
  id=String(body.data.id);
 }
 if(id) {
  const o=await env.DB.prepare('SELECT * FROM orders WHERE provider=? AND provider_id=?').bind(provider,id).first();
  if(o) await refresh(o,env,true);
 }
 return {received:true};
}
const app = {async fetch(request,env) {
 // Explicit live bindings never fall back to sandbox credentials.
 if(env.PAYMENTS_MODE==='live') env={...env,STRIPE_KEY:env.STRIPE_LIVE_KEY,STRIPE_WEBHOOK_SECRET:env.STRIPE_LIVE_WEBHOOK_SECRET,MP_TOKEN:env.MP_LIVE_TOKEN,MP_WEBHOOK_SECRET:env.MP_LIVE_WEBHOOK_SECRET};
 const origin=request.headers.get('Origin'),url=new URL(request.url);
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'};
 if(origin===env.SITE_ORIGIN) headers['Access-Control-Allow-Origin']=origin;
 try {
  const isHook=url.pathname.startsWith('/webhooks/');
  if(!isHook&&origin!==env.SITE_ORIGIN) fail(403,'Origem não permitida.');
  if(request.method==='OPTIONS') return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST, GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization'}});
  let value;
  if(request.method==='POST'&&url.pathname==='/orders') value=await create(request,env);
  else if(request.method==='POST'&&url.pathname==='/promos/redeem') value=await redeem(request,env);
  else if(request.method==='POST'&&url.pathname==='/coupons/check') value=await checkCoupon(request,env);
  else if(request.method==='POST'&&/^\/orders\/[^/]+\/email$/.test(url.pathname)) value=await emailReport(request,env,url.pathname.split('/')[2]);
  else if(request.method==='GET'&&url.pathname.startsWith('/orders/')) value=await status(request,env,url.pathname.slice(8));
  else if(request.method==='POST'&&url.pathname==='/webhooks/stripe') value=await webhook(request,env,'stripe');
  else if(request.method==='POST'&&url.pathname==='/webhooks/mercadopago') value=await webhook(request,env,'mercadopago');
  else fail(404,'Rota não encontrada.');
  return new Response(JSON.stringify(value),{headers});
 }catch(e){return new Response(JSON.stringify({error:e.status?e.message:'Não foi possível confirmar o pagamento. Consulte novamente.'}),{status:e.status||503,headers})}
}};

export default {...app,async fetch(request,env,ctx){const route=await metaRoute(request,env);if(route)return route;const response=await app.fetch(request,env,ctx);ctx?.waitUntil(runMeta(env));return response},async scheduled(_event,env,ctx){ctx.waitUntil(Promise.all([runMeta(env),probeMeta(env,'sportdna')]))}};
