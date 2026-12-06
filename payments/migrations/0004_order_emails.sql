-- E-mail informado no Pix (a consulta do Mercado Pago não devolve o e-mail do pagador). Usado só para entregar o relatório.
CREATE TABLE IF NOT EXISTS order_emails(order_id TEXT PRIMARY KEY,email TEXT NOT NULL);
