# Entrega do conector e dos canais em 26 de dezembro de 2026

**Marco verificado.** O [plano de migração](../plans/PLAN-migration.md) avançou até a leitura autenticada pelo aplicativo instalado e a verificação dos canais. A instalação anterior continuou disponível. A retirada do serviço anterior continua pendente de decisão de Felipe.

## O que entrou

| Revisão | Escopo |
| --- | --- |
| [96f5106](https://github.com/zhiru/postiz-app/commit/96f5106fa524c7f07020ee720211ad43aec12c24) | Consultas e rascunhos pelo ChatGPT, verificação de marca e concessão, canais isolados de consulta e entrega, bloqueio de repetição de execuções importadas e documentação do projeto. |
| [3d4e983](https://github.com/zhiru/postiz-app/commit/3d4e983192be343b3201a34fb3b70c674e24db07) | Compatibilidade com os cabeçalhos enviados pelo ChatGPT. A [investigação](../investigation/INVESTIGATION-20261226-mcp.md) registra como reproduzir a falha. |

A revisão independente apontou problemas de revogação de upload, leitura de marcas arquivadas, configuração parcial do MCP, comprovação de inscrição e quebras de linha. A repetição de comprovantes foi testada também após a exclusão da mídia. O teste de assinatura cobre arquivos de chave com e sem quebra de linha, inclusive em CRLF.

## Provas

| Ambiente | O que foi verificado | Alcance |
| --- | --- | --- |
| Construção isolada | API, worker, frontend e comparação da interface. Suíte com 4.647 testes TypeScript, 47 testes dos serviços de integração e 10 testes Python. | Testes com dados controlados. A conferência de tradução inclui nove chaves novas no [registro visual](../ui-migration-log.md). |
| PostgreSQL de teste | Autorização, leitura, transferência de arquivo, repetição, recusa depois da revogação e restrição a rascunhos. | O ensaio do MCP usa um banco descartável e não publica. |
| Interface simulada | Busca, teclado, confirmação, cancelamento, troca de marca e ausência de caixa em duas larguras. | Simulação do DOM. O teste não reproduz um aparelho físico. |
| Aplicativo instalado | Listagem de marcas, filtro dos canais e navegação de todas as páginas do período de teste. Os identificadores vieram da instalação de destino. | Leitura autenticada. Nenhum canal ou item da amostra apareceu sob outra marca. |
| Entrada de eventos | Consulta das inscrições e das mídias. Os dois endereços aceitaram um evento assinado com a lista de entradas vazia e recusaram corpo alterado ou sem assinatura. | Evento sintético sem mensagens de clientes. |
| NeuralTalk | Consulta da caixa vinculada, sua capacidade e a primeira página de destinos. | Nenhum contato recebeu mensagem de teste. |

## Continuidade

- As regras importadas ficaram pausadas. As execuções históricas e seus recibos foram conferidos sem reenvio. A fila do destino estava vazia após a validação.
- As páginas de entrada responderam nos dois sistemas. Os processos do Postiz anterior permaneceram ativos durante a troca. O conector conserva uma dependência de revogação de autorizações importadas.
- Os vínculos privados, as contagens por conta, as cópias de segurança e os arquivos de mídia ficam fora do Git. A conferência da cópia do banco incluiu leitura do arquivo e comparação de contagens. A restauração integral continua sem ensaio.
- A [conferência de operação](../operations/RUNBOOK-diagnostics.md) deve ser repetida se mudar o endereço, a autorização ou o cliente do conector. Não deduza autorização de envio a partir deste registro.
