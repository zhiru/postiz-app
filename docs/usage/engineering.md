# Guia de engenharia

> Revisão em 2026-12-26T12:03:51Z

## Onde começar

> Revisão em 2026-12-26T12:03:51Z

Leia o [fluxo do projeto](../development/WORKFLOW-felipe-mali.md), as [convenções da base](../../CLAUDE.md) e o [mapa técnico](../architecture/README.md). Os comandos abaixo partem da raiz com Node 26, pnpm e o cliente Prisma compatível com a revisão. Siga as versões fixadas em [package.json](../../package.json).

| Mudança | Verificação mínima útil |
| --- | --- |
| Documentação | `node scripts/check-docs.mjs` e `node --test scripts/check-docs.test.mjs` |
| Gateway, conexões ou entrega isolada | `node --test ops/mali-pilot/*.spec.cjs` |
| Vínculos de canais | `python3 -m unittest discover -s ops/mali-pilot -p 'test*.py'` |
| Aprovação e feed | `pnpm exec tsx --test 'libraries/nestjs-libraries/src/database/prisma/studio/*.spec.ts'` |
| Fluxos e NeuralTalk | `pnpm exec tsx --test 'libraries/nestjs-libraries/src/database/prisma/flows/*.spec.ts' 'libraries/nestjs-libraries/src/integrations/neuraltalk*.spec.ts'` |
| Suíte TypeScript | `pnpm exec tsx --test --test-concurrency=2 'apps/**/*.spec.ts' 'libraries/**/*.spec.ts'` |
| Contrato visual | `bash scripts/ui-migration-check.sh` e prova da tela alterada. |

## O que cada prova cobre

> Revisão em 2026-12-26T12:03:51Z

Os testes de transporte usam respostas simuladas. Uma conexão real exige uma leitura autorizada pelo próprio canal. O [ensaio do conector](../../ops/mali-pilot/verify-mcp.cjs) requer backend compilado e banco PostgreSQL local descartável com esquema preparado. Use apenas a instância isolada da tarefa, com nome terminado em `_test` e `MALI_FIXTURE_ONLY=true`. Aponte o processo de teste para ela antes de executar `node ops/mali-pilot/verify-mcp.cjs`. Confira a [política de dados](../policies/test-database-safety.md).

Se mudar código compartilhado, compile API e worker com `pnpm --dir apps/backend run build` e `pnpm --dir apps/orchestrator run build`. Para a interface, confira as variáveis de [build-web](../../ops/mali-pilot/build-web) e o ambiente de destino. A configuração do piloto e a de produção geram comportamentos diferentes.

Uma mudança intencional de rotas, traduções ou controles exige revisar a diferença antes de atualizar a referência e explicá-la no [registro visual](../ui-migration-log.md). A comparação automatizada não comprova a tela no celular.

## Ensaio de organizações e aprovações

> Revisão em 2026-12-31T21:27:42Z

Use apenas um contêiner sem rede e um PostgreSQL descartável dedicado por socket em `/run/mali-qa`. Verifique o banco `mali_test_disposable`, usuário `mali_qa` e a ausência de volumes de produção. Forneça a URL de teste pelo ambiente privado. Execute `pnpm exec prisma generate` e `NODE_ENV=test node --import tsx ops/mali-pilot/verify-brand-split.cjs`. O [ensaio](../../ops/mali-pilot/verify-brand-split.cjs) cria um esquema independente por execução, inclui os três grupos fictícios e valida a migração de ida e volta. Descarte a instância com o laboratório da tarefa.

O ensaio usa Prisma e transações reais. As mídias, a identificação do canal e a validação externa são fictícias. O teste positivo de reserva termina em reversão e não inicia processos de entrega. Confira ainda `pnpm run test`, os testes dos serviços auxiliares e `bash scripts/ui-migration-check.sh`. O [procedimento de transição](../operations/RUNBOOK-transition.md) detalha como verificar as credenciais sem registrá-las.
