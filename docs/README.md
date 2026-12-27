# Mali Posts

> Revisão em 2026-12-27T02:19:43Z

Documentação do produto e do trabalho de **Felipe** com a **Mali** (`hermes-agent`). O Mali Posts usa PostQueen como base. O repositório também preserva manuais e histórico dessa base.

## Encontre o caminho pela tarefa

> Revisão em 2026-12-27T02:19:43Z

| Quero… | Começar por | Como conferir |
| --- | --- | --- |
| Revisar um carrossel ou Reel no celular | [Aprovações por marca](usage/approvals.md) | A decisão vale para a versão aberta e não dispara envio. |
| Descobrir por que apareceu outro canal | [Marcas e permissões](features/brands.md) | Compare duas abas e a resposta da API. |
| Conferir rascunhos no ChatGPT | [Conector MCP](integrations/INTEGRATION-chatgpt.md) | Use uma marca e um intervalo explícitos. |
| Ver se um evento pode iniciar uma resposta | [Instagram e automações](integrations/INTEGRATION-instagram.md) | Separe assinatura, recebimento, fluxo e entrega. |
| Verificar uma caixa e seus destinos | [NeuralTalk](integrations/INTEGRATION-neuraltalk.md) | Confirme o vínculo com a marca sem enviar mensagem. |
| Pesquisar uma falha em produção | [Diagnóstico sem envio](operations/RUNBOOK-diagnostics.md) | Pare diante de resultado incerto. Preserve os recibos. |
| Preparar a troca de serviço | [Transição reversível](operations/RUNBOOK-transition.md) | Verifique acessos, rotas, coletas, links e recuperação. |
| Acompanhar a migração | [Plano e aceite](plans/PLAN-migration.md) | Compare o realizado, as pendências e as exclusões. |

## Engenharia e decisões

> Revisão em 2026-12-26T12:55:08Z

| Etapa | Fonte mantida |
| --- | --- |
| Entender os limites do produto | [Glossário](GLOSSARY-project-terminology.md), [arquitetura](architecture/README.md) e [componentes](components/README.md) |
| Passar um pedido para a Mali | [Instruções do projeto](../AGENTS.md), [fluxo de trabalho](development/WORKFLOW-felipe-mali.md) e [modelos](templates/README.md) |
| Desenvolver e testar | [Guia de engenharia](usage/engineering.md), [traduções](i18n/README.md), [políticas](policies/README.md) e [atualizações de origem](development/GUIDE-upstream.md) |
| Revisar | [Entrada de revisão](REVIEW.md) e [análise de mudanças](development/GUIDE-pull-request-analysis.md) |
| Entregar e recuperar | [Autorização](policies/integration-and-release.md) e [operação por etapas](operations/RUNBOOK-release.md) |
| Encontrar material herdado | [Catálogo do repositório](catalog/README.md) e [registros de trabalho](catalog/records.md) |

## Como saber se um documento vale hoje

> Revisão em 2026-12-26T12:01:54Z

Guias descrevem os contratos mantidos. Um plano lista critérios de aceite. Um registro mostra o que foi observado numa revisão e num ambiente. Para decidir se um recurso está ativo, confira a versão e o ambiente de destino. Valide o mapa com `node scripts/check-docs.mjs` na raiz.
