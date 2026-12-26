# Arquitetura do Mali Posts

> Revisão em 2026-12-26T12:04:47Z

O estúdio mantém o planejamento por marca na interface do PostQueen. A versão desta branch integra a API, os processos de entrega e os canais em serviços com responsabilidades distintas. A presença de um arquivo no repositório não indica que o recurso esteja ligado em um ambiente.

## Caminhos de uma solicitação

> Revisão em 2026-12-26T12:04:47Z

```mermaid
flowchart LR
  UI[Painel ou link de revisão] --> GW[Gateway]
  GPT[ChatGPT com OAuth] --> GW
  IG[Entrada assinada do Instagram] --> GW
  GW --> WEB[Frontend Next.js]
  GW --> API[API NestJS]
  API --> DB[(Prisma e PostgreSQL)]
  API --> READ[Consulta de canais]
  API --> WF[Temporal]
  WF --> WORK[Worker de fluxos e NeuralTalk]
  WORK --> DB
  WORK --> CH[Transporte de canal]
  API --> PUB[Entrega dedicada do Instagram]
```

A figura descreve os caminhos possíveis. Cada ação depende das permissões e das chaves de ativação do ambiente. O editor, o MCP e um convite de revisão entram por rotas distintas.

## Responsabilidade e ponto de inspeção

> Revisão em 2026-12-26T12:04:47Z

| Camada | Responsabilidade | Fonte |
| --- | --- | --- |
| Interface | Seleção por aba, calendário, aprovações e confirmações. | [Componentes Mali](../../apps/frontend/src/components/mali) e [cliente de requisições](../../libraries/helpers/src/utils/custom.fetch.func.ts) |
| Entrada | Separar sessão do painel, visitante, OAuth, mídia e evento assinado. | [Gateway](../../ops/mali-pilot/gateway.cjs) e [rotas MCP](../../ops/mali-pilot/studio-mcp.cjs) |
| API | Resolver organização, pessoa, marca e ação. | [Guarda de perfil](../../libraries/nestjs-libraries/src/services/auth/profile-access/profile-access.guard.ts) e [rotas](../../apps/backend/src/api/routes) |
| Persistência | Versão editorial, vínculos, estado da fila e recibos. | [Esquema](../../libraries/nestjs-libraries/src/database/prisma/schema.prisma) e [serviços do estúdio](../../libraries/nestjs-libraries/src/database/prisma/studio) |
| Trabalho assíncrono | Conservar a identidade da execução, verificar estado e executar a atividade adequada. | [Workflows](../../apps/orchestrator/src/workflows), [atividades](../../apps/orchestrator/src/activities) e [inicialização](../../ops/mali-pilot/offline.cjs) |
| Canal | Limitar as consultas e entregas a operações e destinos permitidos. | [Leitor](../../ops/mali-pilot/reader.cjs), [transporte](../../ops/mali-pilot/channel-relay.cjs) e [Instagram](../../ops/mali-pilot/instagram-feed.cjs) |

## Limites de mudança

> Revisão em 2026-12-26T12:04:47Z

- A seleção da aba informa o contexto. A API autoriza cada operação. Trabalhos em segundo plano precisam de seu próprio escopo e de nova conferência antes da entrega.
- Regras específicas de um serviço ficam no provedor ou adaptador correspondente. Reaproveite o contrato comum antes de criar uma exceção.
- Preserve os históricos de Temporal. Use versões novas quando uma mudança quebrar o contrato gravado de um workflow ou uma assinatura de atividade.
- A entrega por canal e o conector MCP são independentes. O painel pode estar apto a publicar enquanto a ferramenta do ChatGPT só grava rascunhos.

Veja [marcas](../features/brands.md), [ChatGPT](../integrations/INTEGRATION-chatgpt.md), [Instagram](../integrations/INTEGRATION-instagram.md) e [NeuralTalk](../integrations/INTEGRATION-neuraltalk.md).
