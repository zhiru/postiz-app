# NeuralTalk por marca

> Revisão em 2026-12-26T12:05:32Z

## Abrir uma caixa

> Revisão em 2026-12-26T12:05:32Z

1. Selecione a marca e entre em **NeuralTalk**. A [tela](../../apps/frontend/src/components/mali/neuraltalk-publication.tsx) solicita os canais, as mídias e o histórico daquele perfil.
2. Uma marca sem caixa vinculada deve indicar a ausência. Não use a caixa de outra marca para contornar a restrição.
3. Com papel de gestão, confirme a caixa, o tipo de canal, a capacidade de saída e os destinos disponíveis. Consultar destinos pode envolver dados pessoais. Registre apenas o resultado agregado.

## Limites de entrega

> Revisão em 2026-12-26T12:05:32Z

A [API](../../apps/backend/src/api/routes/neuraltalk.integrations.controller.ts) exige contexto de marca. O [serviço de publicação](../../libraries/nestjs-libraries/src/integrations/neuraltalk.publish.service.ts) verifica canal, mídia e pedido. Em modo real exige confirmação explícita, conteúdo ou arquivo válido e, se houver agendamento, uma data futura dentro do intervalo permitido.

A prévia de confirmação mostra caixa, destinos, horário, anexos e texto. Em ensaio de interface, use dados fictícios e cancele. Uma troca de marca durante a confirmação deve interromper a operação. Verifique que nenhum registro entrou na fila.

A execução dedicada usa `maliNeuralTalkPublishWorkflowV1` e recibos individuais. A repetição de um mesmo `requestId` precisa corresponder ao mesmo pedido. Se faltar a resposta de um destinatário, confira o recibo e o histórico autorizado antes de qualquer nova ação. Um resultado parcial não autoriza reenviar para a lista toda.

## Onde investigar

> Revisão em 2026-12-26T12:05:32Z

Compare [provedor](../../libraries/nestjs-libraries/src/integrations/social/neuraltalk.provider.ts), [validação de anexo](../../libraries/nestjs-libraries/src/integrations/neuraltalk.attachment.ts) e [transporte](../../ops/mali-pilot/channel-relay.cjs). As credenciais permanecem no serviço de canal. A API de consulta e o worker de entrega têm acessos separados.

Para uma falha, use os [testes do serviço](../../libraries/nestjs-libraries/src/integrations/neuraltalk.publish.spec.ts) e do [transporte](../../ops/mali-pilot/channel-relay.spec.cjs). Verifique falha de autorização, caixa divergente, repetição e recusa de uma operação de escrita pela conexão de leitura.
