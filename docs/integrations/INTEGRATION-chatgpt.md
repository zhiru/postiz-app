# ChatGPT e o Mali Posts

> Revisão em 2026-12-26T12:05:32Z

**Contrato do conector do estúdio.** Habilitado com `MALI_STUDIO_MCP` e as condições de produção do [modo de estúdio](../../libraries/nestjs-libraries/src/chat/oauth-types.ts). O inventário efetivo é o resultado de `tools/list` no endereço conectado. Instalações diferentes podem expor ferramentas diferentes.

## Conectar e limitar o acesso

> Revisão em 2026-12-26T12:05:32Z

A conexão usa a rota `/mcp-oauth-dynamic` no domínio do produto, descoberta OAuth, registro dinâmico e consentimento com PKCE. O gateway separa a chamada do conector da sessão do painel. A autorização depende de usuário ativo, aplicativo dinâmico, concessão válida e vínculo de gestão em todas as marcas do espaço. Não eleve o papel de uma pessoa apenas para fazer a conexão funcionar.

Uma autorização migrada pode depender da validação de revogação no serviço anterior. Mantenha a origem disponível nessa fase. Teste uma autorização nova e a revogação antes de propor a retirada dessa dependência. Nunca copie um token para o chat, URL de diagnóstico ou documento.

## Consultar sem alterar

> Revisão em 2026-12-26T12:05:32Z

Exemplo de pedido — “Na marca Azul, liste os rascunhos desta semana em horário de Brasília. Mostre data, canal e formato. Não crie nem altere conteúdo.”

1. Descubra a marca com `groupList`. Em caso de ambiguidade, confirme o identificador correto antes de avançar.
2. Filtre `integrationList` por `group`. Para calendário, use o mesmo identificador em `customer` de `postsListTool`. Normalize o intervalo para UTC e mostre o fuso da resposta.
3. Leia desde `page=0` enquanto `hasMore` for verdadeiro. Cada página tem até 50 itens. Separe rascunho, fila e publicado. Confira detalhes com `getPostTool`.
4. Use `analyticsSummaryTool`, `analyticsPostsTool` ou `analyticsPostTool` para o histórico disponível. Preserve a distinção entre métrica zerada e informação ausente.

## Alterar um rascunho autorizado

> Revisão em 2026-12-26T12:05:32Z

- A ferramenta `integrationSchedulePostTool` do estúdio aceita `type=draft`. A data organiza o calendário. A operação não despacha a postagem. Para repetir exatamente o mesmo pedido, reenvie a mesma `idempotencyKey`. Em caso de conflito, confira o rascunho original.
- Para transferência de arquivo, use `uploadMediaTool` ou o par `prepareMediaUpload` e `completeMediaUpload`. O comprovante de transferência é temporário e de uso único. Um arquivo pendente de vínculo só pode ser associado pelo criador autorizado.
- Para editar, consulte `version`, valide com `validatePostTool` e revise a prévia. `updatePostTool` só grava com `dryRun=false` e `previewHash` correspondente. Mudança de versão, comentário ou vínculo de revisão interrompe a edição por esse caminho.
- Compare o resultado no calendário da mesma marca. A lista de automações mostra o estado. Ativar respostas exige decisão específica.

## Verificar

> Revisão em 2026-12-26T12:05:32Z

Confira a [autorização](../../libraries/nestjs-libraries/src/chat/studio.grant.ts), as [ferramentas](../../libraries/nestjs-libraries/src/chat/studio.tools.ts), os [uploads](../../libraries/nestjs-libraries/src/chat/studio.upload.ts), as [métricas](../../libraries/nestjs-libraries/src/chat/studio.analytics.ts) e o [ensaio isolado](../../ops/mali-pilot/verify-mcp.cjs). Em serviço, use apenas consultas autorizadas. Uma resposta HTTP de descoberta não comprova acesso a uma marca.
