# Botões de afiliado — 07/12/2026

O filtro de oito dias em `assets/affiliates.js` ocultava todos os links de raquetes, embora 90 cadastros estivessem com status `verified`. Datas de verificação de 17–18/11/2026 eram tratadas como expiração do link oficial. As fotos aprovadas permaneciam, explicando a diferença observada no relatório.

Links oficiais Meli com status `verified` agora continuam visíveis independentemente da idade da última verificação. Isso não afirma estoque atual nem renovação de atribuição: as datas e links originais foram preservados. Status `unavailable`, `pending`, `needs_review` e links inseguros continuam bloqueados. A validade das alternativas diretas Nike não foi alterada. Não foram criados links para modelos sem afiliado cadastrado.

Validação: 13 testes de afiliados aprovados; relatório de exemplo em 390 e 1280 px com três botões Meli, sem erros de JavaScript, sem overflow e sem violações axe WCAG A/AA no relatório. A correção compartilhada também restaura os links Meli de RUN afetados pelo mesmo filtro, sem alterar seu motor de recomendação.

Reconciliação antes da mudança: 103 arquivos públicos HTML/JS/CSS/JSON coincidem byte a byte com `main` de25d27. Produção anterior: versão Cloudflare `77bf9e67-fc21-4eb6-989a-242ddcc9f490` (06/12/2026). Código do Claude preservado em checkout isolado. GitHub Pages continua desativado.

A manutenção de disponibilidade continua necessária; falha ou ausência de consulta não deve reescrever `checkedAt` nem reativar anúncio indisponível. Não confundir validação do endereço afiliado com disponibilidade atual do anúncio.
