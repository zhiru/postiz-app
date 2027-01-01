# Isolamento de marcas

> Revisão em 2026-12-26T12:04:47Z

Uma organização pode ter várias marcas. A marca ativa limita as telas de conteúdo e operação. A lista de marcas permitidas tem escopo mais amplo para permitir a troca. Um nome de canal duplicado não basta para associar contas.

## Onde conferir o limite

> Revisão em 2026-12-26T12:04:47Z

1. A aba guarda a seleção. O [cliente](../../libraries/helpers/src/utils/custom.fetch.func.ts) monta a requisição. Dados em cache de uma marca não podem reaparecer na próxima.
2. O [gateway](../../ops/mali-pilot/gateway.cjs) exige `showprofile` nas rotas que dependem da marca. A [guarda da API](../../libraries/nestjs-libraries/src/services/auth/profile-access/profile-access.guard.ts) valida o papel, a organização e a marca.
3. A consulta deve limitar o recurso e seu vínculo. Para uma publicação, confira o canal e as mídias. Para o NeuralTalk, confira a caixa e cada destino. Para aprovações, confira a versão compartilhada.
4. O [MCP](../integrations/INTEGRATION-chatgpt.md) usa a própria autorização. Um administrador pode pedir a visão da organização. Ao trabalhar para uma marca, passe explicitamente o filtro dela.

## Publicações por página

> Revisão em 2027-01-01T15:11:00Z

A [consulta da tela](../../apps/frontend/src/components/launches/calendar.context.tsx) separa o cache por organização, marca, filtros, página e quantidade. O [intervalo local](../../apps/frontend/src/components/launches/posts-window.ts) vira dois limites em UTC, com início inclusivo e fim exclusivo. A rota autenticada `GET /posts/list` recebe `from`, `until`, `page` a partir de zero e `limit`. Os filtros de data são opcionais.

O [repositório](../../libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts) aplica o mesmo escopo à contagem e à busca. Ordena por data e usa o identificador como desempate antes de paginar. A consulta de agendadas restringe a fila aos horários futuros. Uma resposta vazia nunca reaproveita posts do calendário.

Na [prova isolada](../../ops/mali-pilot/verify-brand-split.cjs), 13 rascunhos da mesma marca e horário devem ocupar três páginas de 6, 6 e 1. Outra marca, outro estado e o instante final ficam de fora. No [fluxo de leitura](../usage/approvals.md), troque filtros rapidamente e confirme que só a última seleção aparece. Se a última página perder seus itens, a interface deve buscar a última página válida.

## Prova de regressão

> Revisão em 2026-12-26T12:04:47Z

| Cenário com dados de teste | O que deve ocorrer |
| --- | --- |
| Uma aba em Azul e outra em Verde, ambas em Publicações | “Todos os canais” lista só os canais da marca da respectiva aba. |
| Troca de marca enquanto chega uma busca antiga | O resultado anterior não substitui a seleção atual. |
| Marca sem canais | Lista vazia. Nunca escolher o primeiro canal de outra marca. |
| Pessoa sem acesso tenta um ID válido de outra marca | Nenhum conteúdo, anexo, mudança de estado ou nova entrega. |
| Gestor passa para um perfil apenas de leitura | Funções de gestão exigem nova verificação de acesso. |

Um vazamento entre marcas bloqueia o aceite. Registre o cenário com nomes fictícios e siga o [diagnóstico](../operations/RUNBOOK-diagnostics.md).
