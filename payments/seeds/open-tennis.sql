-- Cupom da parceria Open Tennis: 20% no relatório RACKET DNA; a escola recebe 40% do valor pago (comissão).
-- Rodar uma vez, depois da migração 0005, no banco do ambiente (sandbox antes; produção só com aprovação):
--   npx wrangler d1 execute <banco> --remote --file seeds/open-tennis.sql
-- Para encerrar a parceria: UPDATE discount_codes SET active=0 WHERE code='OPENTENNIS';
INSERT INTO discount_codes(hash,code,percent,products,active,expires,created,partner,commission)
VALUES ('70be09fe43a4fdb94f1a9cf66ddc4881d3bf532c5e78730faea3f76ee9659580','OPENTENNIS',20,'["racket-report"]',1,NULL,strftime('%s','now')*1000,'open-tennis',40)
ON CONFLICT(hash) DO UPDATE SET percent=20,products='["racket-report"]',active=1,partner='open-tennis',commission=40;
-- Cupom anterior (grafia OPENTENIS, sem vendas) desativado na troca de nome:
UPDATE discount_codes SET active=0 WHERE code='OPENTENIS';
