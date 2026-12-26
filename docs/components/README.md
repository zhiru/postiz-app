# Componentes do estúdio

> Revisão em 2026-12-26T12:04:47Z

Antes de criar outro controle, confira o [catálogo de componentes Mali](../../apps/frontend/src/components/mali) e a identidade visual da base. Preserve as instruções do [frontend](../../apps/frontend/AGENTS.md).

| Necessidade | Reutilizar | Conferir |
| --- | --- | --- |
| Escolher uma opção | [Pick](../../apps/frontend/src/components/mali/studio/pick.tsx) | Select2 com busca desde a abertura, mesmo para uma única opção. Teste “sao” para “São”, foco, Enter, Escape, toque e falha ao carregar. |
| Confirmar a marca | [Perfis](../../apps/frontend/src/components/mali/mali-profiles.tsx) | Seleção por aba, marca sem canais, troca de contexto e autorização negada. |
| Conferir uma peça | [Revisão](../../apps/frontend/src/components/mali/studio/reviews.tsx) e [prévia](../../apps/frontend/src/components/mali/pilot-review.tsx) | Ordem, legenda, vídeo correto, ausência de mídia e versão alterada. |
| Confirmar entrega | [Confirmação editorial](../../apps/frontend/src/components/mali/confirm-publication.ts) e [NeuralTalk](../../apps/frontend/src/components/mali/neuraltalk-publication.tsx) | Conta, destino, conteúdo, ação, data e cancelamento. |
| Preparar Story | [Editor de Stories](../../apps/frontend/src/components/mali/story-composer.tsx) | Formato, conta selecionada, mídia e recusa quando indisponível. |

## Conferência visual

> Revisão em 2026-12-26T12:04:47Z

Use SVGs de ação com nomes acessíveis e rótulos traduzidos. Teste teclado, toque, foco visível, mensagens de erro e estado sem dados. Faça as verificações de interface nos temas e larguras indicados no [guia do projeto](../../CLAUDE.md) quando alterar o visual. Identifique separadamente testes de DOM, capturas e uso em celular físico. Nunca use nomes ou conversas reais como dados de demonstração.
