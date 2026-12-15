# RACKET DNA: prévia vendedora (dez/2026)

Pedido do dono: quem via o match alto da própria raquete (ou as porcentagens do top 3) na prévia grátis não comprava. A prévia agora não mostra nenhuma nota.

## O que a prévia grátis mostra
- **Sua raquete** (só a do catálogo): nome, ficha básica (peso, cabeça, padrão), "O que ela traz para você" (até 2 pontos fortes que o seu jogo pede) e "Onde dá para melhorar" (até 2 atributos abaixo do alvo, sem números, mais a corda e a tensão).
- **Sem raquete ou fora do catálogo:** o arquétipo de jogo e os 2 atributos que o jogo mais pede.
- **O que está pronto para você:** veredito e match da raquete atual, top 10 com o match de cada uma, raquetes que entregam o que a pessoa pediu, corda ideal (tipo, espessura, 3 opções com preço, tensão), lado a lado, atletas e reviews em PDF de 5 páginas.
- **As 10 raquetes do seu perfil:** lista travada, sem modelo e sem porcentagem. Nada do resultado real vai para a página.

## O que saiu da prévia
- O bloco "Análise da sua raquete" (O que falta, O que pesa contra), que deixava o veredito escapar.
- O top 3 com as porcentagens reais.
- Qualquer menção a manter ou trocar como resultado: aparece só como promessa do relatório.

## Medição
- As posições de CTA continuam `preview_value`, `preview_primary` e `preview_details`; os relatórios do GA4 seguem comparáveis.
- O A/B da ficha ideal (`docs/racket/ab-ficha-gratis.md`) continua ligado, mas a prévia mudou para os dois grupos: comparar só dados a partir da publicação desta mudança.
- Para saber quantas vezes a raquete atual sai em 1º, a medição atual não serve (só conta eventos, sem resultado). Exige decisão sobre privacidade antes de medir.

## Verificação
axe (WCAG 2.2 AA) na prévia, tema claro e escuro, com e sem raquete do catálogo: 0 violações.
