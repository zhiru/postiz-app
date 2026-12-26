# Dados, testes e integrações

> Revisão em 2026-12-26T12:02:49Z

## Escolha a prova pelo risco

> Revisão em 2026-12-26T12:02:49Z

| Pergunta | Ambiente e dados | Limite |
| --- | --- | --- |
| O editor, a permissão ou a validação funcionam? | Teste local, marcas fictícias e dados descartáveis. | Sem rede externa ou credenciais de cliente. |
| O OAuth, a transação e a repetição funcionam? | Banco descartável identificado, esquema compatível e servidor de teste. | Não use uma cópia com tokens válidos. |
| A conta está vinculada? | Consulta autorizada com retorno mínimo e horário. | Confira custo, escopo e eventual renovação de credenciais. |
| Houve entrega? | Recibo do provedor e histórico da operação já autorizada. | Nunca envie um teste real para descobrir. |

## Antes do teste

> Revisão em 2026-12-26T12:02:49Z

Confirme destino, identidade do banco, armazenamento, namespace Temporal e transporte. O nome de um diretório ou o sufixo de uma base, isoladamente, não comprova isolamento. Em testes de banco, confira a instância antes de preparar o esquema. Use Prisma no código. Interrompa diante de DDL destrutiva, destino desconhecido, segredo real ou saída para provedor.

Monte organizações distintas, pelo menos duas marcas, um usuário sem permissão e um recurso por marca. Exercite acesso legítimo, troca de marca, tentativa direta com ID de outra marca e repetição do mesmo pedido. Confira também a ausência de efeitos na fila.

## Registro e diagnóstico

> Revisão em 2026-12-26T12:02:49Z

Registre revisão, comandos, contagens, ambiente, critérios e limites. Remova tokens, URLs assinadas, e-mails, identificadores privados, imagens de clientes, mensagens e segredos de logs, patches e capturas. Mantenha cópias recuperáveis e chaves separadas em armazenamento privado. Um backup lido com sucesso ainda precisa de uma restauração isolada para provar o retorno completo.

Para comandos disponíveis, consulte o [guia de engenharia](../usage/engineering.md).
