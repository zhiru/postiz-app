# Como avaliar uma atualização do PostQueen

> Revisão em 2026-12-26T12:03:51Z

O PostQueen é a base visual e técnica desta linha do Mali Posts. Postiz e adaptações anteriores servem de referência. O [relato histórico de sincronização](../upstream-sync.md) explica por que uma atualização pode envolver mudanças incompatíveis.

## Avaliação

> Revisão em 2026-12-26T12:03:51Z

1. Registre a base em uso, o commit de origem desejado e a branch de destino. Confirme o remoto autorizado para escrita. Compare commits e arquivos sem alterar a linha de trabalho.
2. Separe correções de provedor, interface, esquema e Temporal. Confira os riscos para [marcas](../features/brands.md), [aprovações](../usage/approvals.md), [MCP](../integrations/INTEGRATION-chatgpt.md) e entrega por canal.
3. Em revisão isolada, aplique somente o necessário à tarefa. Preserve as regras para workflows já publicados e as assinaturas das atividades. Valide esquema e dados fictícios antes de propor uma migração.
4. Refaça os [testes](../usage/engineering.md). Registre a base, o que entrou, o que foi adaptado ou excluído e por quê. Vincule o relatório ao [catálogo](../catalog/records.md).

Se faltar compatibilidade para atividades em andamento, preserve a versão anterior até haver uma estratégia de transição. Atualizar a referência da base é uma decisão separada de implantar o artefato.
