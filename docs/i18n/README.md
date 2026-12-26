# Tradução e revisão de textos da interface

> Revisão em 2026-12-26T12:52:56Z

O texto que antecede uma ação deve permitir que a pessoa saiba o que vai acontecer. Ao trocar o idioma, preserve o canal, o destino, o horário e a diferença entre salvar, aprovar, agendar e enviar.

## Onde alterar

> Revisão em 2026-12-26T12:52:56Z

1. Localize o componente e procure uma chave com o mesmo sentido. No cliente, use [`useT`](../../libraries/react-shared-libraries/src/translation/get.transation.service.client.ts). O primeiro argumento de `t` é a chave estável. O segundo fornece o texto em inglês.
2. Confira a [configuração de idiomas](../../libraries/react-shared-libraries/src/translation/i18n.config.ts) e o [catálogo brasileiro](../../libraries/react-shared-libraries/src/translation/locales/pt-BR/translation.json). `pt` e `pt-BR` têm diretórios distintos. Preserve parâmetros de interpolação, gênero, plural e nomes de produtos.
3. Confira o texto renderizado quando faltar uma tradução. Verifique também as mensagens do servidor e do [gateway](../../ops/mali-pilot/gateway.cjs). A tela de entrada é servida pelo gateway e pode ter texto fora do catálogo React.

## Exemplo de mudança com risco de envio

> Revisão em 2026-12-26T12:52:56Z

Na [publicação do NeuralTalk](../../apps/frontend/src/components/mali/neuraltalk-publication.tsx), `mali_neural_confirm` indica que a confirmação autoriza uma entrega real. `mali_neural_now` identifica o envio imediato quando não há data futura. Verifique se o texto e a lista de destinos pertencem à mesma marca antes e depois de alternar a seleção.

| Caso com dados fictícios | Resultado esperado |
| --- | --- |
| Marca sem caixa | A tela informa a ausência e não oferece a caixa de outra marca. |
| Cancelamento da confirmação | Nenhum pedido de envio chega ao servidor. |
| Agendamento futuro | A data e a hora aparecem na confirmação, no idioma da tela. |
| Uso no celular | A pergunta, os destinatários e a ação de cancelar permanecem legíveis. |

## Conferência

> Revisão em 2026-12-26T12:52:56Z

Execute `bash scripts/ui-migration-check.sh` na raiz. O [script](../../scripts/ui-migration-check.sh) compara as chaves encontradas no código com a [lista de referência](../ui-migration-baseline/i18n.txt). Ele não inspeciona o significado das traduções. Confira os arquivos JSON, abra a tela nos idiomas relevantes e valide teclado e toque com o envio simulado.

Para uma alteração intencional do conjunto de chaves, revise todas as diferenças antes de usar `--update`. Essa opção regrava também as outras listas. Registre a justificativa no [histórico da interface](../ui-migration-log.md) e no parecer da tarefa.
