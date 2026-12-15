-- Parcerias (ex.: escola Open Tennis): o cupom pode pertencer a um parceiro, com a comissão em % do valor pago.
ALTER TABLE discount_codes ADD COLUMN partner TEXT;
ALTER TABLE discount_codes ADD COLUMN commission INTEGER;
-- O pedido grava a origem e a comissão no momento da criação, antes de ir para a Stripe ou o Mercado Pago.
ALTER TABLE orders ADD COLUMN partner TEXT;
ALTER TABLE orders ADD COLUMN commission INTEGER;
CREATE INDEX IF NOT EXISTS orders_partner ON orders(partner, created_at);
