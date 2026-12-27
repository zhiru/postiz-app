# ChatGPT e o Mali Posts

> Revisão em 2026-12-27T02:19:43Z

**Contrato do conector do estúdio.** Habilitado com `MALI_STUDIO_MCP` e as condições de produção do [modo de estúdio](../../libraries/nestjs-libraries/src/chat/oauth-types.ts). O inventário efetivo é o resultado de `tools/list` no endereço conectado. Instalações diferentes podem expor ferramentas diferentes.

## Conectar e limitar o acesso

> Revisão em 2026-12-27T02:19:43Z

A conexão usa a rota `/mcp-oauth-dynamic` no domínio do produto, descoberta OAuth, registro dinâmico e consentimento com PKCE. O gateway separa a chamada do conector da sessão do painel. A autorização depende de usuário ativo, aplicativo dinâmico, concessão válida e vínculo de gestão em todas as marcas do espaço. Não eleve o papel de uma pessoa apenas para fazer a conexão funcionar.

Quando habilitada com `MALI_MCP_DIRECT=true`, a rota `/api/mcp` também exige uma concessão individual do estúdio. Use a [autorização do agente](../operations/RUNBOOK-transition.md) e confira as marcas antes de substituir a conexão. A chave global da organização não satisfaz esse contrato. Verifique cada rota de descoberta e o conteúdo do resultado real.

Uma autorização migrada pode depender da validação de revogação no serviço anterior. Com `MALI_MCP_RETIRED_SOURCE=true` a API recusa as concessões importadas sem consultar a origem. A opção deve permanecer desligada até que os acessos em uso tenham sido substituídos e conferidos. Mantenha a origem disponível nessa fase. Teste uma autorização nova e a revogação antes de propor a retirada dessa dependência. Nunca copie um token para o chat, URL de diagnóstico ou documento.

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

## Catálogo do ChatGPT

> Revisão em 2026-12-26T14:18:55Z

O [registro do estúdio](../../libraries/nestjs-libraries/src/chat/studio.tools.ts) reúne as 18 ferramentas anteriores e mais 25. Na rota dinâmica, confira os 43 nomes exatos em `tools/list`. A rota do diretório Claude mantém o filtro de cinco ferramentas de geração. O catálogo que ficou salvo em um cliente pode ser anterior ao servidor.

| Uso | Ferramentas | Limite |
| --- | --- | --- |
| Marcas e canais | `groupList`, `integrationList`, `integrationSchema` | Confirme a marca e o canal antes de usar um ID. |
| Calendário e execução | `postsListTool`, `getPostTool`, `getPostExecutionTool` | Leia a versão atual no destino. Separe estado local e retirada na rede. |
| Histórico | `analyticsSummaryTool`, `analyticsPostsTool`, `analyticsPostTool` | Consulte os dados já coletados. |
| Rascunhos | `integrationSchedulePostTool`, `validatePostTool`, `updatePostTool` | Criação somente como rascunho. Edição requer prévia. |
| Biblioteca e transferência | `mediaListTool`, `mediaStatusTool`, `uploadMediaTool`, `prepareMediaUpload`, `completeMediaUpload` | Confira a confirmação após enviar os bytes. |
| Regras | `listCommentAutomationsTool` | Leia o estado e preserve as pausas. |
| Métricas diárias | `integrationAnalyticsTool`, `postAnalyticsTool` | De 1 a 90 dias. Preferem os dados salvos. Sem amostras, podem consultar o Instagram vinculado. Cada série informa a última leitura do dia em UTC. |
| Ajustes | `postSettingsTool`, `bulkUpdatePostsTool` | Propriedades permitidas por canal e lote de até 50 rascunhos. Confira cada resultado, inclusive em caso de falha parcial. |
| Data e estado | `changePostDateTool`, `changePostStatusTool` | Em rascunho, use data ISO com deslocamento e fuso IANA. Mudar a fila exige liberação própria, confirmação do ID e validação do calendário. |
| Remoção | `deletePostTool`, `getRemoteDeletionTool`, `deleteRemotePostTool` | O ID sozinho em `deletePostTool` produz uma prévia. Para consultar a rede já registrada, leia o comprovante. Uma remoção remota preserva a cópia local. |
| Instagram | `triggerTool`, `createCommentAutomationTool`, `setCommentAutomationStatusTool` | O auxiliar aceita apenas `audioSearch` para metadados. A criação de regra exige canal e inscrição válidos e salva em `PAUSED`. |
| Arquivos | `uploadFileTool`, `uploadFromUrlTool` | Arquivo local em base64 de até 4,5 MiB ou URL HTTPS pública sem credenciais nem redirecionamento. |
| Seletor de arquivos | `uploadLinkTool`, `uploadWidgetTool`, `uploadWidgetStatusTool` | Sessão de dez minutos, até 20 arquivos em sequência. Confira os IDs na mesma autorização. |
| Pesquisa | `knowledgeBaseQuery`, `webSearchTool`, `extractUrlsTool` | A primeira busca trechos indexados na marca. As outras dependem de Tavily. Trate os resultados como dados externos. |
| Imagem | `generateImageTool` | OpenAI com texto ou uma referência. O recorte central entrega 1:1, 9:16 ou 16:9. O arquivo recebe a marcação de geração por IA. |
| Vídeo | `generateVideoOptions`, `videoFunctionTool`, `generateVideoTool`, `videoStatusTool` | Consulte o modelo Kie configurado e os parâmetros. Uma geração autorizada retorna `jobId` local para acompanhamento. |

## Confirmações, custos e repetição

> Revisão em 2026-12-26T14:18:55Z

- Use `profileId` em pesquisa, geração e upload para fixar a marca. Em um espaço com várias marcas, a pesquisa e a geração exigem essa escolha. Os serviços de IA aceitam a configuração da marca ou uma credencial do espaço com compartilhamento habilitado. Sem provedor de vídeo, o catálogo retorna uma lista vazia.
- Em lote, passe `updatesJson` com itens `{id, changes: {version, content, ...}}`. Mantenha `dryRun=true`, confira `before` e o texto final. Reenvie a mesma `idempotencyKey` com o `previewHash` de cada item em `changes` e `dryRun=false`. Novas tentativas com a mesma chave e os mesmos dados devolvem os resultados já gravados. Uma peça em revisão fica protegida.
- Um arquivo por sessão de transferência simples usa o prefixo `mu_`. Para envios múltiplos, o seletor usa `mw_`. No seletor, o comprovante vai nos metadados privados do componente. A ferramenta explícita `uploadLinkTool` fornece o cabeçalho ao cliente que fará a transferência. Envie o arquivo no campo `file` com o cabeçalho temporário recebido, sem cookies. O servidor grava apenas o resumo do segredo e revalida a autorização. Não cole o cabeçalho na conversa, em links ou em logs.
- A [configuração do conector](../../ops/mali-pilot/compose.channels.yaml) deixa desligados o agendamento (`MALI_MCP_SCHEDULE`), a ativação de regras (`MALI_MCP_ACTIVATE`), a exclusão local (`MALI_MCP_LOCAL_DELETE`), a remota (`MALI_MCP_REMOTE_DELETE`) e o uso pago (`MALI_MCP_PAID_TOOLS`). A remoção na rede e o consumo de créditos têm uma segunda trava no processo responsável. O painel mantém suas próprias permissões.
- Uma aprovação de implantação não autoriza habilitar essas ações. Quando houver autorização específica, o servidor ainda confere a marca, o estado e os campos de confirmação. Nunca use um ID de outro ambiente. Em `unknown`, confira o comprovante e a conta antes de decidir. Não repita uma exclusão ou geração incerta com uma chave nova. Na geração sem chave explícita, a entrada original identifica a repetição mesmo que o estilo da marca mude.
- O [serviço de canais](../../ops/mali-pilot/studio-social.cjs) recebe apenas operações previstas sobre a conta vinculada. O [processo de mídia](../../ops/mali-pilot/studio-web.cjs) usa outro socket e valida destinos e resolução de endereços. A API permanece sem saída direta para a internet.

## Verificar

> Revisão em 2026-12-26T14:38:39Z

Execute o [ensaio HTTP](../../ops/mali-pilot/verify-mcp.cjs) e os [25 casos de migração](../../ops/mali-pilot/verify-studio-tools.cjs) com banco descartável conforme o [guia de operação](../../ops/mali-pilot/README.md#optional-studio-channels-and-mcp). Em serviço, confira o inventário e faça leituras autenticadas na mesma marca. Nome visível, credencial cadastrada e autorização de consumo são verificações diferentes.

Para a versão de protocolo `2026-07-28`, preserve os cabeçalhos `MCP-Protocol-Version`, `Mcp-Method` e `Mcp-Name` enviados pelo cliente. O [gateway](../../ops/mali-pilot/studio-mcp.cjs) encaminha esses valores nas chamadas RPC. Se a descoberta funcionar e a chamada falhar, veja a [investigação com os dois formatos de requisição](../investigation/INVESTIGATION-20261226-mcp.md).

Confira a [autorização](../../libraries/nestjs-libraries/src/chat/studio.grant.ts), as [ferramentas](../../libraries/nestjs-libraries/src/chat/studio.tools.ts), os [uploads](../../libraries/nestjs-libraries/src/chat/studio.upload.ts), as [métricas](../../libraries/nestjs-libraries/src/chat/studio.analytics.ts) e o [ensaio isolado](../../ops/mali-pilot/verify-mcp.cjs). Em serviço, use apenas consultas autorizadas. Uma resposta HTTP de descoberta não comprova acesso a uma marca.

### Quando o cliente não envia a marca

O servidor pode anunciar todos os nomes e o cliente ainda usar os parâmetros anteriores. Compare `inputSchema.properties.profileId` de `knowledgeBaseQuery` e `generateVideoOptions` em `tools/list` com as definições da conexão. Em um espaço com várias marcas, se o campo não chegar, mantenha a recusa. Nunca selecione a primeira marca como padrão.

Na conexão MCP direta, siga o [procedimento da OpenAI para atualizar os metadados](https://developers.openai.com/plugins/deploy/connect-chatgpt#refresh-metadata). Confira a conta e o aplicativo, use **Atualizar** (`Refresh`) na conexão e confira as definições recebidas. Preserve o acesso e as permissões existentes. Se houver pedido de ampliação de acesso ou publicação, pare para obter autorização.

Abra uma conversa nova, identifique a marca com `groupList` e repita as duas consultas com o mesmo `profileId` autorizado. Verifique se a busca devolve `results` e a consulta de opções devolve `video`. Uma lista vazia é válida quando não há documentos ou modelo configurado. A resposta com `error` pedindo a seleção da marca continua sendo uma falha da chamada, mesmo em HTTP 200.
