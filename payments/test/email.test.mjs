import {test,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../src/worker.mjs';
import {digest} from '../src/security.mjs';
let sqlite,env,oldFetch,messages,provider;
const id='81f87685-15e9-42b9-8074-6f13b94597ab',token='a'.repeat(64),origin='https://sportdna.com.br';
const text='Seu relatório completo: raquete recomendada, medidas e recomendações.';
const req=(report=text,t=token)=>new Request('https://api.example/orders/'+id+'/email',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify({report,email:'outro@example.com'})});
beforeEach(async()=>{
 sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../migrations/0001.sql',import.meta.url),'utf8'));
 const prepare=(sql,params=[])=>({bind:(...p)=>prepare(sql,p),first:async()=>sqlite.prepare(sql).get(...params)||null,run:async()=>sqlite.prepare(sql).run(...params)});
 env={DB:{prepare},SITE_ORIGIN:origin,PAYMENTS_MODE:'test',RATE_SECRET:'fixture',STRIPE_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'fixture',RESEND_KEY:'re_fixture',EMAIL_DE:'SPORT DNA <hi@sportdna.com.br>'};
 sqlite.prepare('INSERT INTO orders(id,token_hash,product,provider,amount,mode,provider_id,state,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id,await digest(token),'racket-report','stripe',1999,'test','cs_unit','paid',Date.now());
 provider={id:'cs_unit',client_reference_id:id,metadata:{sportdna_product:'racket-report'},amount_total:1999,currency:'brl',livemode:false,payment_status:'paid',status:'complete',customer_details:{email:'sportdna-qa@example.com'}};
 oldFetch=globalThis.fetch;messages=[];globalThis.fetch=async(url,init)=>{if(String(url).startsWith('https://api.resend.com/')){messages.push(JSON.parse(init.body));return new Response(JSON.stringify({id:'email-fixture'}),{status:200})}return new Response(JSON.stringify(provider),{headers:{'content-type':'application/json'}})};
});
afterEach(()=>{sqlite.close();globalThis.fetch=oldFetch});
test('envia somente ao e-mail confirmado pelo provedor e escapa HTML',async()=>{const r=await worker.fetch(req(text+' <img src=x onerror=alert(1)>'),env);assert.equal(r.status,200);assert.deepEqual(await r.json(),{sent:true,emailId:'email-fixture'});assert.equal(messages.length,1);assert.deepEqual(messages[0].to,['sportdna-qa@example.com']);assert.ok(!messages[0].html.includes('<img'));assert.match(messages[0].html,/&lt;img/);assert.equal(messages[0].reply_to,'hi@sportdna.com.br')});
test('reconfere pagamento antes de enviar',async()=>{provider.payment_status='unpaid';assert.equal((await worker.fetch(req(),env)).status,403);assert.equal(messages.length,0)});
test('recusa token errado',async()=>{assert.equal((await worker.fetch(req(text,'b'.repeat(64)),env)).status,404);assert.equal(messages.length,0)});
test('limita reenvio e não grava relatório',async()=>{assert.equal((await worker.fetch(req(),env)).status,200);assert.equal((await worker.fetch(req(),env)).status,429);assert.equal(messages.length,1);assert.deepEqual(sqlite.prepare('PRAGMA table_info(report_emails)').all().map(x=>x.name),['order_id','attempted_at'])});
test('recusa relatório vazio, origem indevida e e-mail ausente',async()=>{assert.equal((await worker.fetch(req(''),env)).status,400);const bad=req();bad.headers.set('Origin','https://other.example');assert.equal((await worker.fetch(bad,env)).status,403);provider.customer_details=null;assert.equal((await worker.fetch(req(),env)).status,409);assert.equal(messages.length,0)});
test('recusa provedor de produção e modo live',async()=>{provider.livemode=true;assert.equal((await worker.fetch(req(),env)).status,403);assert.equal((await worker.fetch(req(),{...env,PAYMENTS_MODE:'live'})).status,503);assert.equal(messages.length,0)});

test('não confirma envio sem comprovante do provedor',async()=>{const previous=globalThis.fetch;globalThis.fetch=async(url,init)=>String(url).startsWith('https://api.resend.com/')?new Response('{}',{status:200}):previous(url,init);assert.equal((await worker.fetch(req(),env)).status,502)});
test('PDF do relatório vai como anexo; PDF inválido é recusado antes de enviar',async()=>{
 const pdf={filename:'racket-dna-speed-mp.pdf',data:Buffer.from('%PDF-1.7 fixture').toString('base64')};
 const r=await worker.fetch(new Request('https://api.example/orders/'+id+'/email',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({report:text,pdf})}),env);
 assert.equal(r.status,200);assert.deepEqual(messages[0].attachments,[{filename:pdf.filename,content:pdf.data}]);assert.match(messages[0].text,/em anexo, em PDF/);
 for(const bad of [{filename:'../x.pdf',data:pdf.data},{filename:'a.exe',data:pdf.data},{filename:'a.pdf',data:Buffer.from('MZ fake').toString('base64')}]){
  sqlite.prepare('DELETE FROM report_emails').run();
  const b=await worker.fetch(new Request('https://api.example/orders/'+id+'/email',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({report:text,pdf:bad})}),env);
  assert.equal(b.status,400,JSON.stringify(bad.filename));
 }
 assert.equal(messages.length,1);
});
test('e-mail traz link para reabrir o relatório (respostas no fragmento); resumo inválido só tira o link',async()=>{
 const send=async extra=>{sqlite.exec('DROP TABLE IF EXISTS report_emails');messages.length=0;
  return worker.fetch(new Request('https://api.example/orders/'+id+'/email',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({report:text,...extra})}),env)};
 let r=await send({resume:'eyJsdmwiOiJiZWcifQ'});assert.equal(r.status,200);
 const link='https://sportdna.com.br/racket/?retomar='+id+'.'+token+'#r=eyJsdmwiOiJiZWcifQ';
 assert.ok(messages[0].text.includes(link));assert.match(messages[0].html,/Abrir meu relatório/);assert.ok(messages[0].html.includes(link));
 for(const bad of ['<script>','a b','x'.repeat(8001)]){r=await send({resume:bad});assert.equal(r.status,200);assert.ok(!messages[0].text.includes('retomar='))}
 const o=await worker.fetch(new Request('https://api.example/orders/'+id,{headers:{Origin:origin,Authorization:'Bearer '+token}}),env);
 assert.ok(Number.isFinite((await o.json()).createdAt));
});
test('Pix: o Mercado Pago não devolve o e-mail; o relatório vai ao e-mail informado no Pix',async()=>{
 const pid='ORD-unit',pixId='72b8a5b2-0000-4000-8000-0000000000aa';
 sqlite.prepare('INSERT INTO orders(id,token_hash,product,provider,amount,mode,provider_id,state,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(pixId,await digest(token),'racket-report','mercadopago',1999,'test',pid,'paid',Date.now());
 const e={...env,MP_TOKEN:'TEST-unit',MP_TEST_CREDENTIALS_CONFIRMED:'true',MP_WEBHOOK_SECRET:'fixture'};
 provider={id:pid,external_reference:pixId,country_code:'BRA',total_amount:'19.99',status:'processed',status_detail:'accredited',live_mode:false,transactions:{payments:[{amount:'19.99',status:'processed',status_detail:'accredited',payment_method:{id:'pix'}}]}};
 const send=()=>worker.fetch(new Request('https://api.example/orders/'+pixId+'/email',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({report:text})}),e);
 assert.equal((await send()).status,409);assert.equal(messages.length,0); // sem e-mail guardado (pedidos antigos)
 sqlite.exec('CREATE TABLE IF NOT EXISTS order_emails(order_id TEXT PRIMARY KEY,email TEXT NOT NULL)');sqlite.prepare('INSERT INTO order_emails VALUES (?,?)').run(pixId,'pix-qa@example.com');
 const r=await send();assert.equal(r.status,200);assert.deepEqual(messages[0].to,['pix-qa@example.com']);
});
