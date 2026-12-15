# RACKET DNA: parceria Open Tennis (dez/2026)

**Link da escola:** `https://sportdna.com.br/racket/?parceiro=opentennis`

Abre o teste normal. Sem cadastro, painel ou checkout separado.

## Regras
- **Aluno:** 20% de desconto no relatório, aplicado sozinho. Com o preço de R$ 24,99, paga R$ 19,99. O preço final aparece no aviso da página inicial, nos botões da prévia e no checkout, antes de pagar.
- **Escola:** 40% do valor pago (R$ 8,00 por venda), antes das taxas do meio de pagamento. Repasse mensal por Pix, feito à mão.
- **O que entra no repasse:** só pedidos confirmados pela Stripe ou pelo Mercado Pago e não estornados. Pendentes, expirados, cancelados e estornados ficam de fora.

## Como funciona
1. O link guarda a origem no aparelho por 60 dias. Vale também quem volta outro dia, recarrega a página ou volta do checkout. A conferência no servidor fica em cache por 12 h, para alunos no mesmo Wi-Fi não estourarem o limite por IP.
2. A página confere o cupom `OPENTENNIS` no servidor (`/coupons/check`). Cupom desativado ou fora do ar: o aluno vê o preço cheio e nada quebra.
3. O checkout recebe o desconto já conferido e mostra R$ 24,99 riscado e R$ 19,99. O campo de código promocional some, para não somar cupons.
4. O servidor confere o cupom de novo ao criar o pedido. Grava `partner='open-tennis'` e `commission=40` no pedido **antes** de chamar a Stripe ou o Mercado Pago. Mudar o cupom num pedido já criado é recusado.
5. A venda é contada pelo pedido (id único) e pelo id da transação do provedor (único). Cada uma aparece uma vez.

Quem digitar `OPENTENNIS` à mão no checkout também ganha o desconto e conta para a escola.

## Repasse mensal
```
cd payments
node scripts/repasse-parceiros.mjs --parceiro open-tennis --mes 2026-12 --saida repasse-open-tennis-2026-12.csv
```
- **Acesso:** precisa de login na Cloudflare (`npx wrangler login`). O script só lê o banco e não faz Pix.
- **Quando rodar:** a partir do dia 5. O mês da venda é a data do pedido, no horário de Brasília; até lá entram os Pix confirmados na virada do mês.
- **Estornos atrasados:** estorno de venda de mês anterior aparece como `estorno_mes_anterior` com valor negativo, para descontar se aquela venda já tiver sido repassada.

## Publicação (só com aprovação; nada disso foi feito)
1. **Banco:** aplicar `payments/migrations/0005_partners.sql`. É aditiva (só adiciona colunas e um índice). Depois rodar `payments/seeds/open-tennis.sql` no banco do ambiente.
2. **Ordem:** publicar o Worker de pagamentos e depois o site. Sem a migração, os cupons antigos continuam funcionando (o código cai no caminho antigo), mas o link não dá desconto.
3. **Para encerrar:** `UPDATE discount_codes SET active=0 WHERE code='OPENTENNIS';` Quem já pagou continua com acesso.

## Testes
- `payments/test/partners.test.mjs`: cupom, cartão, Pix, pendente, estorno, compra sem link, troca de cupom no mesmo pedido e banco sem a migração.
- `payments/test/e2e-parceiro.local.mjs`: celular (Playwright) + servidor real + banco em memória, com Stripe e Mercado Pago **simulados**. Cobre link, recarregar, voltar sem o parâmetro, Pix pendente e confirmado, cartão, compra normal, repasse e estorno.
- axe (WCAG 2.2 AA): aviso, prévia e checkout com o desconto, nos temas claro e escuro, com 0 violações.
- **Ainda não testado:** sandbox real da Stripe e do Mercado Pago. O worker `sportdna-payments-sandbox` não foi criado, e as credenciais Teste do Mercado Pago seguem pendentes (`payments/README.md`).
