#!/usr/bin/env node
/* Repasse mensal de parceiros (ex.: Open Tennis). Gera um CSV para o Pix manual; não paga nada.
   Uso:
     node scripts/repasse-parceiros.mjs --parceiro open-tennis --mes 2026-12 [--banco sportdna-payments-test] [--modo live] [--saida repasse.csv]
     node scripts/repasse-parceiros.mjs --parceiro open-tennis --mes 2026-12 --entrada pedidos.json   (JSON exportado do D1, para conferência offline)
   Regras:
   - Conta só pedidos do parceiro com estado "paid" (pagamento confirmado pela Stripe ou pelo Mercado Pago e não estornado).
   - Pendentes, expirados, cancelados, inválidos e estornados ficam de fora. Cada pedido aparece uma vez (id do pedido e id da transação são únicos).
   - Comissão = % gravado no pedido × valor efetivamente pago (já com o desconto), antes das taxas do meio de pagamento, arredondado ao centavo.
   - Mês da venda = data de criação do pedido, no horário de Brasília. Rode depois do dia 5 para pegar Pix confirmados na virada do mês.
   - Estornos de vendas de meses anteriores aparecem no fim, para descontar se aquela venda já tiver sido repassada. */
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';

const TZ_OFFSET_MS=3*3600*1000; // Brasília, sem horário de verão
export function monthRange(month){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês no formato AAAA-MM.');
 const [y,m]=month.split('-').map(Number);
 return {start:Date.UTC(y,m-1,1)+TZ_OFFSET_MS,end:Date.UTC(m===12?y+1:y,m===12?0:m,1)+TZ_OFFSET_MS};
}
const brl=c=>(c/100).toFixed(2).replace('.',',');
const day=ms=>new Date(ms-TZ_OFFSET_MS).toISOString().slice(0,10);
export const commissionOf=o=>Math.round(o.amount*(o.commission||0)/100);
export function buildPayout(rows,{partner,month,mode='live'}){
 const {start,end}=monthRange(month);
 const seen=new Set(),mine=[];
 for(const o of rows){
  if(o.partner!==partner||o.mode!==mode||seen.has(o.id)||(o.provider_id&&seen.has(o.provider+':'+o.provider_id)))continue;
  seen.add(o.id);if(o.provider_id)seen.add(o.provider+':'+o.provider_id);mine.push(o);
 }
 const sales=mine.filter(o=>o.state==='paid'&&o.created_at>=start&&o.created_at<end).sort((a,b)=>a.created_at-b.created_at);
 const lateRefunds=mine.filter(o=>o.state==='revoked'&&o.created_at<start).sort((a,b)=>a.created_at-b.created_at);
 const total=sales.reduce((t,o)=>t+o.amount,0),commission=sales.reduce((t,o)=>t+commissionOf(o),0);
 const head='tipo;data;pedido;meio;id_transacao;valor_pago_brl;desconto_pct;comissao_pct;comissao_brl';
 const line=(tipo,o,sign=1)=>[tipo,day(o.created_at),o.id,o.provider==='stripe'?'cartao':'pix',o.provider_id||'',brl(o.amount),o.discount||0,o.commission||0,brl(sign*commissionOf(o))].join(';');
 const lines=[head,...sales.map(o=>line('venda',o)),...lateRefunds.map(o=>line('estorno_mes_anterior',o,-1)),
  ['total_mes',month,'','','',brl(total),'','',brl(commission)].join(';')];
 return {csv:lines.join('\n')+'\n',sales:sales.length,total,commission,lateRefunds:lateRefunds.length};
}
function args(){const a=process.argv.slice(2),o={};for(let i=0;i<a.length;i+=2)o[a[i].replace(/^--/,'')]=a[i+1];return o}
if(import.meta.url===`file://${process.argv[1]}`){
 const o=args();if(!o.parceiro||!o.mes){console.error('Use --parceiro <slug> --mes AAAA-MM');process.exit(1)}
 if(!/^[a-z0-9-]{2,40}$/.test(o.parceiro)){console.error('Parceiro inválido.');process.exit(1)}
 let rows;
 if(o.entrada)rows=JSON.parse(readFileSync(o.entrada,'utf8'));
 else{
  const sql=`SELECT id,provider,provider_id,amount,discount,partner,commission,mode,state,created_at FROM orders WHERE partner='${o.parceiro}'`;
  const out=JSON.parse(execFileSync('npx',['wrangler','d1','execute',o.banco||'sportdna-payments-test','--remote','--json','--command',sql],{encoding:'utf8'}));
  rows=out[0]?.results||[];
 }
 if(!Array.isArray(rows))rows=rows.results||[];
 const r=buildPayout(rows,{partner:o.parceiro,month:o.mes,mode:o.modo||'live'});
 if(o.saida)writeFileSync(o.saida,r.csv);else process.stdout.write(r.csv);
 console.error(`${r.sales} venda(s) · pago R$ ${brl(r.total)} · repasse R$ ${brl(r.commission)}${r.lateRefunds?` · ${r.lateRefunds} estorno(s) de meses anteriores para conferir`:''}`);
}
