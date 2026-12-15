-- Cupom da parceria Open Tênis: 20% no relatório RACKET DNA; a escola recebe 40% do valor pago (comissão).
-- Rodar uma vez, depois da migração 0005, no banco do ambiente (sandbox antes; produção só com aprovação):
--   npx wrangler d1 execute <banco> --remote --file seeds/open-tenis.sql
-- Para encerrar a parceria: UPDATE discount_codes SET active=0 WHERE code='OPENTENIS';
INSERT INTO discount_codes(hash,code,percent,products,active,expires,created,partner,commission)
VALUES ('f7a6a60b2789734c9bda783740b1129fb56bca7cd357a62b2ec4c260ceeabdef','OPENTENIS',20,'["racket-report"]',1,NULL,strftime('%s','now')*1000,'open-tenis',40)
ON CONFLICT(hash) DO UPDATE SET percent=20,products='["racket-report"]',active=1,partner='open-tenis',commission=40;
