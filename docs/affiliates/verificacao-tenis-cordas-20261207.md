# Tênis e cordas — links oficiais e regressão de data — 07/12/2026

## Diagnóstico e correção

A correção PR170 já contempla as ofertas Meli de RUN: 228 ofertas cadastradas como verificadas, abrangendo 154 modelos. Não foi necessário mudar esse código novamente.

As cordas tinham um filtro separado em `racket/cordas-afiliados.js`. O limite de oito dias ocultava os 38 links, verificados em 22/11/2026. Foi removida apenas a condição de expiração por idade. Status, data original, URL oficial, modelo, bitola e demais dados foram preservados. Ofertas pendentes/indisponíveis, URLs inseguras, datas inválidas e integrações internacionais continuam bloqueadas. Não foram criados links para as cordas sem oferta validada.

## Verificação

- 20 testes de afiliados aprovados: URL oficial exata, identificação do modelo, atributos sponsored/noopener, negativas de segurança e preservação das ofertas indisponíveis.
- As 38 ofertas de cordas embutidas no JS coincidem integralmente com `racket/cordas-ofertas.json`.
- Testes de cordas simulam 9 dias, um ano e dez anos após a verificação. Testes de tênis cobrem todas as 228 ofertas, com datas em 2027 e 2036.
- Chrome em 390 e 1280 px: exemplo RUN com 5 botões e exemplo RACKET com 11 links de cordas (incluindo lista expandível). Todos os hrefs correspondem exatamente às URLs oficiais cadastradas. Zero erros de JavaScript, overflow ou violações axe WCAG A/AA no relatório.
- No navegador, simulados 2036 para os 228 links de tênis e os 38 links de cordas: todos continuam renderizando.
- Antes da correção, 103 arquivos públicos foram conciliados com main `7510c32cf9942e3065298a33a58db6a751511d62`. Única alteração pública planejada: arquivo de ofertas de cordas. Produção anterior: `d92e8d08-271b-4a51-a195-222de45db803`.

## Limites da validação

A checagem confirma que o site exibe os links oficiais já cadastrados, sem reescrever parâmetros nem usar URLs diretas de produto em seu lugar. Não recertifica comissão ou estoque: requisições automáticas aos links Meli receberam HTTP 403. Datas de verificação não foram renovadas artificialmente. O vendedor pode pausar/remover o anúncio e o Mercado Livre pode alterar disponibilidade ou atribuição. Essa manutenção é independente da correção que impede os botões de sumirem pela passagem do tempo.

GitHub Pages permanece desativado. Checkout, motor, preços e catálogo não foram alterados.
