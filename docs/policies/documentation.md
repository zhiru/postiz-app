# Como manter a documentação

> Revisão em 2026-12-26T12:02:49Z

## Onde colocar cada informação

> Revisão em 2026-12-26T12:55:08Z

| Tipo | Destino e nome | Conteúdo |
| --- | --- | --- |
| Contrato mantido | `architecture/`, `features/`, `components/`, `i18n/`, `policies/` ou `usage/` | Responsabilidade, regra, limite, falha esperada, código e teste. |
| Integração | `integrations/INTEGRATION-assunto.md` | Autorização, dados, entrada, saída, repetição e diagnóstico. |
| Procedimento | `development/GUIDE-assunto.md`, `operations/RUNBOOK-assunto.md` | Condições, passos, critério de parada e recuperação. |
| Proposta | `rfc/RFC-assunto.md` | Alternativas e decisão em aberto. Registre o que Felipe decidiu antes de promover a regra. |
| Plano aberto | `plans/PLAN-assunto.md` | Escopo, progresso, pendências, critérios e ambiente. |
| Entrega, incidente ou revisão | `activities/ACTIVITY-AAAAMMDD-assunto.md`, `investigation/INVESTIGATION-AAAAMMDD-assunto.md` ou `pullrequest/REVIEW-AAAAMMDD-assunto.md` | Fatos da revisão examinada, evidência sanitizada, limites e decisão. |

Crie um registro quando houver informação para preservar. Um ajuste pequeno cabe na descrição da alteração. Guias pessoais do projeto usam `development/WORKFLOW-assunto.md`. Prefira um texto canônico com links a cópias que possam divergir.

## Vigência e histórico

> Revisão em 2026-12-26T12:02:49Z

Em guias mantidos, indique a revisão logo abaixo dos títulos de nível um e dois, em UTC, com o formato `> Revisão em AAAA-MM-DDThh:mm:ssZ`. Atualize os blocos cujo sentido mudou. Indique separadamente uma decisão expressa com a data conhecida e o escopo de Felipe. Se a data original for desconhecida, registre a data da revisão.

Preserve data e contexto de registros antigos. Ao concluir um plano, ligue o histórico à entrega, aos testes e às pendências transferidas. Atualize os links do mapa se mudar o caminho. Catálogos, modelos, registros históricos, documentação herdada e conteúdo consumido pelo aplicativo têm finalidade própria. Mantenha os dados privados fora do Git.

## Conferência

> Revisão em 2026-12-26T12:02:49Z

1. Entre pelo [mapa](../README.md) e siga links relativos até cada página nova. Um arquivo sem caminho de entrada continua perdido, mesmo que aponte de volta ao mapa.
2. Confira se a tarefa, a fonte e o teste estão acessíveis. Para comportamento dependente de configuração, descreva a condição de ativação.
3. Na raiz, execute `node scripts/check-docs.mjs` e `node --test scripts/check-docs.test.mjs`. A verificação é local, sem banco nem rede.
4. Revise os textos manualmente. A verificação cobre o alcance dos arquivos Markdown, os caminhos relativos de links em linha dos guias Mali e os carimbos das seções mantidas. Não avalia sites externos, significado, permissões ou disponibilidade em produção.
