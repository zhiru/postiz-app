# Diagnóstico sem publicar

> Revisão em 2026-12-26T12:06:25Z

## Antes de investigar

> Revisão em 2026-12-26T12:06:25Z

Registre a hora, a versão observada, a marca e a operação afetada em registro privado. Diferencie tela, API, worker, transporte e provedor. Respeite o escopo de leitura. O caminho de menor risco é verificar o estado existente antes de gerar uma nova ação.

## Matriz de diagnóstico

> Revisão em 2026-12-26T12:06:25Z

| Sintoma | Conferência inicial | Onde parar |
| --- | --- | --- |
| Um canal de outra marca aparece | Compare seleção da aba, filtro, `showprofile`, papel efetivo, organização e vínculo. Reproduza com dados fictícios. | Não use esse canal. Trate exposição de outra marca como bloqueio. |
| A prévia perdeu a aprovação | Compare versão, horário, anexos, decisão mais recente e validade do link. | Preserve a decisão original. Não reaproveite um link vencido. |
| O ChatGPT consulta a origem antiga | Compare metadados OAuth, destino do caminho dinâmico e IDs de canais em uma consulta autorizada. | Uma URL correta com IDs antigos ainda exige investigar o roteamento. |
| O conector perdeu acesso | Confira estado do aplicativo, vínculo em cada marca e revogação na origem se a autorização foi migrada. | Não substitua por chave geral nem amplie permissões. |
| Evento ausente ou duplicado | Confira conta, campos inscritos, assinatura, recebimento, retenção, chave de repetição e estado do fluxo. | Preserve a pausa e a fila de eventos. Não reenvie o histórico. |
| Destino ausente no NeuralTalk | Verifique caixa, capacidade de saída, vínculo do contato e papel do usuário. | Não use outra caixa nem crie conversa de teste. |
| Métrica ou arquivo ausente | Separe falta de acesso, cota do provedor, URL expirada e ausência de original. | Não preencha com zero ou substitua por uma mídia parecida. |
| Entrega sem resposta | Consulte fila, reserva, recibos, histórico e operação no destino. | Não repita automaticamente. Reconcilie o resultado antes de decidir. |

## Como conferir as filas

> Revisão em 2026-12-26T12:57:58Z

O [worker do estúdio](../../ops/mali-pilot/offline.cjs) exclui as filas dos provedores sociais e de recorte de vídeo. O [módulo do Temporal](../../libraries/nestjs-libraries/src/temporal/temporal.module.ts) também registra filas de e-mail. A frase do log sobre `main` e `media` resume a configuração. Consulte o inventário real antes de diagnosticar uma falha.

1. Confirme o ambiente e o namespace usados pelo worker. No cliente Temporal daquele ambiente, consulte `temporal workflow count -q 'ExecutionStatus="Running"'`. Uma execução em espera também pode ser contabilizada.
2. Execute `temporal task-queue describe --task-queue main --task-queue-type activity`. Confira os consumidores e o tamanho aproximado da fila. Repita para `media`, `email`, `email-bulk` e a fila de interesse. Trate identificadores de processos como dados internos.
3. Confira o estado na aplicação e o recibo da operação. A [publicação do NeuralTalk](../../libraries/nestjs-libraries/src/integrations/neuraltalk.publish.service.ts) usa `main`. A ausência de consumidor em uma fila chamada `neuraltalk` é compatível com esse caminho. A presença de um consumidor de e-mail não prova envio ou credencial configurada.

## Critério de encerramento

> Revisão em 2026-12-26T12:06:25Z

Confirme a correção no mesmo caminho e ambiente, verifique ausência de efeitos indevidos e registre o que segue sem prova. Se houver dados de cliente, use a referência privada do caso. Consulte o [modelo de incidente](../templates/README.md#incidente-e-continuidade).
