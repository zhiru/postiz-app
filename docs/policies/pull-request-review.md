# Política de revisão

> Revisão em 2026-12-26T12:02:49Z

## Quem decide

> Revisão em 2026-12-26T12:02:49Z

Felipe define o resultado esperado e decide sobre integração e produção. A Mali prepara a entrega e pode fazer uma revisão independente em execução separada, somente leitura, com a revisão exata e o pedido original. Se a mesma execução escreveu e releu a solução, registre **autorrevisão**. Quando a independência exigida não estiver disponível, registre a lacuna para Felipe.

## Critério de parecer

> Revisão em 2026-12-26T12:02:49Z

| Situação observada | Parecer |
| --- | --- |
| Vazamento entre marcas, perda de dados, envio não solicitado ou quebra de compatibilidade | Bloquear e indicar o cenário reproduzível. |
| Requisito descumprido ou regressão demonstrada | Pedir correção na mesma frente. |
| Prova necessária ausente ou alvo diferente | Informar o que falta e a revisão realmente avaliada. |
| Falha idêntica na base | Mostrar a comparação e o risco restante. |
| Melhoria opcional fora do pedido | Registrar sem ampliar o escopo. |
| Critérios demonstrados | Registrar aceite técnico com revisão, ambiente e limites. |

Avalie novas mudanças após a correção, incluindo os chamadores afetados. Um parecer técnico não concede permissão para integrar ou liberar. Use o [procedimento de análise](../development/GUIDE-pull-request-analysis.md).
