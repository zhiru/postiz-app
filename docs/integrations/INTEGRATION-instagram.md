# Instagram, eventos e publicação

> Revisão em 2026-12-26T12:05:32Z

## Quatro verificações diferentes

> Revisão em 2026-12-26T12:05:32Z

| Camada | Prova de leitura | O que falta provar |
| --- | --- | --- |
| Conta | O canal corresponde ao identificador externo e à marca. | Acesso a eventos e permissão de entrega. |
| Evento | A conta está inscrita no app e no campo esperado. | Chegada e autenticação de um evento real. |
| Automação | O histórico e o estado do fluxo pertencem ao canal correto. | Condições do gatilho, ação autorizada e recibo. |
| Publicação | Versão, conta e mídia estão prontas. | Autorização de envio e confirmação do provedor. |

A inscrição em `messages` cobre esse campo. Verifique separadamente os campos necessários a comentários. A consulta de assinatura é somente leitura. Uma alteração de inscrição pode afetar atendimento e outros consumidores do mesmo app.

## Entrada de eventos

> Revisão em 2026-12-26T12:05:32Z

O [gateway](../../ops/mali-pilot/gateway.cjs) preserva os bytes e a assinatura de `POST /api/public/ig-webhook`. No modo de canais reais, o [controlador](../../apps/backend/src/api/routes/ig-webhook.controller.ts) verifica a assinatura antes de resolver o dono da entrada. O [serviço de fluxos](../../libraries/nestjs-libraries/src/database/prisma/flows/flows.service.ts) decide se o evento corresponde a uma automação.

Mantenha os fluxos pausados durante uma importação. Preserve histórico e recibos. Não reapresente execuções arquivadas ou mensagens antigas. Para avaliar uma regra, duplique apenas sua estrutura com dados fictícios em teste isolado. Exercite assinatura inválida, repetição, conta divergente e fluxo pausado. Consulte a [atividade de fluxo](../../apps/orchestrator/src/activities/flow.activity.ts).

## Feed e Stories

> Revisão em 2026-12-26T12:05:32Z

O feed usa [validação e reserva](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-instagram.service.ts) próprias. Confira a [versão editorial](../usage/approvals.md), canal, mídia, formato e horário. Stories têm [editor próprio](../../apps/frontend/src/components/mali/story-composer.tsx). O transporte de mensagens não é um atalho para publicar no feed.

Um horário vencido ou uma resposta incerta requer reconciliação. Veja o [manual de entrega](../../ops/mali-pilot/README.md) antes de qualquer nova tentativa. Um Story antigo sem mídia recuperável continua pendente até localizar o original correto.
