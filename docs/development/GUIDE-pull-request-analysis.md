# Como analisar uma mudança

> Revisão em 2026-12-26T12:03:51Z

## Fixe a revisão

> Revisão em 2026-12-26T12:03:51Z

1. Identifique repositório, tarefa, branch alvo, base e revisão examinada. Para alterações locais, use a árvore Git ou o resumo criptográfico do patch. Não invente uma PR.
2. Leia o pedido, limites, testes e decisões mais recentes. Examine o diff completo, inclusive arquivos novos e mudanças nas instruções.
3. Compare o comportamento com a base. Uma regra proposta dentro do próprio diff não pode aprovar o diff.

## Siga a ação até o efeito

> Revisão em 2026-12-26T12:03:51Z

| Entrada | Verifique também | Caso de falha |
| --- | --- | --- |
| Seletor de marca | Cache, cabeçalho da requisição, guarda, consulta e arquivo resultante. | ID de uma segunda marca ou marca vazia. |
| Aprovação | Permissão do link, versão, anexos, data e decisão mais recente. | Reabrir um link após editar o carrossel. |
| MCP | Concessão, usuário ativo, organização, marca, ferramenta e efeito no banco. | Token revogado ou repetição com conteúdo diferente. |
| Evento de Instagram | Assinatura, dono da conta, evento duplicado, status do fluxo, fila e recibos. | Evento repetido recebido por fluxo pausado. |
| NeuralTalk | Caixa, destino, anexo, confirmação, agendamento e recibo individual. | Troca de marca na confirmação ou resposta incerta do destino. |

Compare o teste que falha na revisão com a mesma prova na base quando houver dúvida sobre regressão. Registre o arquivo, a linha, o cenário, o impacto e a forma de verificar a correção. Sinalize evidência ausente. A revisão não altera o código.

## Dê o parecer

> Revisão em 2026-12-26T12:03:51Z

Use o [modelo](../templates/README.md#parecer), indique se o resultado é reproduzível e diferencie testes simulados de verificação no serviço. Confira a revisão atual de novo antes de comunicar o resultado. Mantenha a [política de revisão](../policies/pull-request-review.md) como referência.
