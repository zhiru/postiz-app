# Transição do Postiz para o Mali Posts

> Revisão em 2026-12-27T02:26:25Z

Este procedimento prepara uma troca reversível. **A origem continua atendendo.** Felipe decide cada mudança em produção e a retirada posterior. O [plano](../plans/PLAN-migration.md) separa provas locais, consentimentos e resultados observados. Use o [procedimento de implantação](RUNBOOK-release.md) para conferir versões, autorização, filas e retorno.

Trabalhe no contêiner da tarefa, na raiz do repositório. Os comandos abaixo usam a pasta [ops/mali-pilot](../../ops/mali-pilot/README.md). Nos exemplos, `DIR` representa um caminho absoluto privado novo, sem links simbólicos, pertencente ao operador, modo 0700. Arquivos privados usam 0600. Não grave dados, tokens, argumentos de callback, cabeçalhos, chaves nem capturas do painel no Git. Não reutilize os diretórios entre lotes.

## Antes da primeira mudança

> Revisão em 2026-12-27T02:26:25Z

1. Registre a revisão, as versões em execução, a configuração de rotas, os consumidores por caminho e os serviços protegidos. Identifique o controlador de cada coleta. Separe os ambientes de operação e revisão.
2. Confira que não há publicação em fila, recorrência, reserva em curso ou automação ativa. Preserve os recibos, retornos pendentes, regras pausadas e histórico. Nunca reinjete execuções antigas.
3. Guarde cópias protegidas dos dois bancos, arquivos locais, cofres, configuração, trilhas de auditoria e permissões. Guarde as chaves separadamente. Teste a restauração em uma rede isolada sem workers, saída para provedores ou retransmissão de eventos. Um catálogo de backup legível não basta.
4. Reúna as opções aprovadas sobre a composição real. [Transição](../../ops/mali-pilot/compose.transition.yaml) pressupõe os serviços de canais e o índice pronto. [Reconexão](../../ops/mali-pilot/compose.reconnect.yaml) exige uma política privada e a rede de consulta. Valide a configuração resolvida sem imprimir segredos. Confirme cada montagem, inclusive os arquivos novos do gateway e os sockets. Habilitar um serviço interno e rotear tráfego são etapas distintas.

## 1. Acessos do ChatGPT

> Revisão em 2026-12-27T02:26:25Z

- Confira as concessões importadas, revogadas, locais e inelegíveis com [check-copy.cjs](../../ops/mali-pilot/check-copy.cjs). Preserve a verificação na origem enquanto houver acessos importados necessários. Conte usuários distintos separadamente de concessões.
- Registre o cliente no destino e obtenha novo consentimento por titular, com PKCE. Valide a descoberta de `/mcp-oauth-dynamic`, as marcas permitidas e uma leitura de calendário. Confirme que a API recusa o acesso a outra marca. Não use chaves de organização para simular o usuário.
- Teste a revogação em uma concessão descartável. Mantenha os acessos usados pela equipe. Só após a substituição e o aceite use `MALI_MCP_RETIRED_SOURCE=true` no backend. A opção recusa concessões importadas, inclusive se a origem estiver fora do ar. Não converte nem apaga tokens. Confira o [contrato](../integrations/INTEGRATION-chatgpt.md).

## 2. Cliente do agente e rota direta

> Revisão em 2026-12-27T02:26:25Z

A rota `/api/mcp` precisa aceitar o cliente do agente com as permissões do estúdio. O gateway com `MALI_MCP_DIRECT=true` separa o token individual da sessão do painel. A chave antiga da organização não é aceita. Preserve a conexão atual até validar a substituta.

1. No mesmo computador do Chrome autorizado, use um ambiente POSIX com retorno local em `127.0.0.1`. Em `DIR/allowed.json`, forneça `brands` com a lista exata de identificadores autorizados. Não exponha essa porta na rede.
2. Execute `node ops/mali-pilot/connect-agent.cjs connect DIR`. Confira a conta, abra a URL privada de `consent.json` e leia a tela de consentimento. O retorno é de uso único e vale cinco minutos. O utilitário confere emissor, estado, código e marcas pela rota dinâmica antes de gerar `agent.json`. Se a autorização tiver ocorrido e a conferência falhar, revise a nova concessão no painel antes de repetir.
3. Teste a rota direta em ambiente isolado. Na troca autorizada, coordene a alteração de rota com a configuração de apenas esse cliente. Instale o novo acesso por referência protegida no serviço do agente. Preserve a referência anterior para retorno. Execute `node ops/mali-pilot/connect-agent.cjs verify DIR` e confirme também uma chamada originada no processo real. Valide o resultado da ferramenta, a lista de marcas e a ausência de consultas à origem. HTTP 200 isoladamente é insuficiente.

## 3. Canais, retornos e eventos

> Revisão em 2026-12-27T02:26:25Z

Com `MALI_CHANNEL_RECONNECT=true` no gateway e backend, um administrador com gestão da marca pode revisar a reconexão de um canal existente. Verifique antes as URLs registradas no provedor e mantenha os retornos antigos. A rota nova aceita apenas um desafio próprio, vinculado à sessão, marca, operador e canal. Reconfira permissões no retorno. Uma conta diferente, negação, erro, expiração ou repetição não deve substituir a atual.

- O serviço separado recebe `providers.json` com `clients` por provedor (identificador e segredo do aplicativo em `clientId` e `clientSecret`) e `accounts` com `org`, `profile`, `channel`, `provider`, `subject`, `label` e `operators`. Instagram exige `pageId` e `username`. O Perfil da Empresa exige `location`. Não habilite `allowMeteredRead` no X sem liberação de custo. O escopo do YouTube é de leitura. Verifique cotas e autorizações específicas antes de usar cada provedor.
- Monte no serviço somente a política privada, uma chave binária independente de 32 bytes chamada `candidate-key`, o socket e o diretório de saída. Ele não deve receber o banco nem o cofre em uso. O retorno produz uma proposta cifrada. Essa etapa não troca o acesso em uso, não habilita publicação e não renova credenciais compartilhadas. Um novo consentimento pode afetar sessões externas. Execute-o somente com autorização do titular.
- Fora da rede, reúna cópias privadas de `providers.json`, `candidate.bin`, `candidate-key`, `TIPO.key` e `TIPO.vault`. Confira a origem do arquivo e seu SHA-256. Execute `node ops/mali-pilot/prepare-connection.cjs DIR TIPO SHA256`. Para cada finalidade aprovada (`reader`, `channels` ou `publisher`), revise o arquivo `TIPO.next` e o vínculo esperado. O comando não instala o cofre. Preserve a versão anterior, valide a leitura da conta e interrompa se o aplicativo ou sujeito não corresponder.
- A ponte de Instagram é compartilhada. Redirecione apenas o destino de eventos do Mali Posts. Em cópia isolada, teste assinatura válida e inválida, escopo por conta, repetição após reinício e ausência de respostas. Na troca real, compare recibos, pendências e erros sem reenviar eventos ou iniciar automações.

## 4. Coletas com um único responsável

> Revisão em 2026-12-27T02:26:25Z

[maintenance.cjs](../../ops/mali-pilot/maintenance.cjs) executa uma rodada manual. Use o mesmo escopo privado da conciliação e apenas o banco de destino. A rotina não agenda tarefas nem controla o Temporal. Enquanto a origem for responsável, mantenha as escritas de manutenção do destino bloqueadas.

| Responsabilidade | Alcance do ensaio |
| --- | --- |
| Comentários, posts externos e métricas | Leitura delimitada de Instagram por canal elegível, dados dos últimos sete dias e deduplicação. Itens remotos entram como histórico. Comentários permanecem recebidos. |
| Posts ausentes | Contagem de atrasos e reservas, sem repetição de envio. |
| Renovação | Diagnóstico de validade e necessidade de reconexão, sem renovar tokens. |
| E-mail e duas versões de resumo | Uma prévia agregada local, sem destinatários, fila ou tráfego SMTP. |

Execute `node ops/mali-pilot/maintenance.cjs audit DIR`. Para ensaiar as coletas autorizadas, use `collect DIR` com o socket de leitura e depois `plan DIR` sobre `observed.json`. Verifique a cobertura dos canais, os dados encontrados e as exclusões. A rodada não substitui coletas de outros provedores, a renovação automática ou o envio de e-mail. Decida separadamente quais rotinas continuarão necessárias.

A aplicação de uma rodada exige confirmação externa de que os coletores equivalentes na origem já pararam. Confira os dois ambientes imediatamente antes e depois. Só nesse cenário, com autorização, use `MALI_MAINTENANCE_OWNER=destination`, `RUN_CRON` ausente e `handoff.json` com `owner` igual a `destination`, `legacyCollectors` zero, `checkedAt` em milissegundos nos últimos cinco minutos e `fingerprint` do plano. O comando `apply DIR` registra uma tentativa exclusiva por diretório. A declaração do operador não é uma trava distribuída. Arquivos ausentes, nulos ou inválidos não comprovam uma transferência. Só aceite uma escrita com o modo `applied` e uma nova leitura dos registros. Se o resultado for incerto, confira os registros antes de outra rodada. Não mantenha dois executores.

## 5. Links e autorização por marca

> Revisão em 2026-12-27T02:26:25Z

Gere o índice durante a conciliação antes de mudar a rota. Monte **somente** `index.json` no diretório privado de links do gateway, em leitura. Com `MALI_SHARED_LINKS=true`, o caminho `/p/ID?share=true` usa o ID anterior ou atual. O índice inclui itens exclusivos do destino. Uma colisão bloqueia a geração. A API confere a associação atual entre organização, membro, marca, canal e publicação. O índice não concede acesso.

Esta prévia exige sessão mesmo que a pessoa conheça o link. Valide essa escolha com os responsáveis por compartilhamentos externos antes da troca. Para convidados, continue usando a revisão ou o convite próprio com as regras originais de expiração e revogação. Não converta um ID em acesso público nem reative um convite vencido. Verifique login, troca de marca, sessão expirada e recurso indisponível no celular e no computador. A ausência do original deve ficar visível.

## 6. Diferenças, restauração e retorno

> Revisão em 2026-12-27T02:26:25Z

Prepare `scope.json` com `version` igual a 1, `source` e `target` como organizações distintas, `since` e `until` em UTC, `expectedPosts` para o total ativo na origem e `channels` com `from`, `to`, `oldBrand`, `brand` e `provider`. Confira a identidade do perfil no provedor. O nome da conta sozinho não confirma sua identidade. Limite cada janela a 31 dias e cada conjunto a 50 mil registros. Os posts são comparados em todo o escopo. A janela se aplica às métricas, aos agregados e aos comentários da origem. Não inclua canais de revisão nem TikTok.

Se o identificador do provedor tiver sido transformado, confirme o par usando o registro privado da importação e uma segunda evidência de propriedade. Inclua no canal um objeto `binding` com `source` e `target` aprovados independentemente. Cada valor é o SHA-256 hexadecimal da codificação UTF-8 de `JSON.stringify(['mali-channel-v1', organizationId, profileId, id, providerIdentifier, internalId, createdAt])` na respectiva instalação. Use a data ISO UTC com milissegundos. Não gere uma aprovação automática a partir da semelhança de nomes. Uma mudança de conta, marca ou associação exige nova conferência. Se a identidade não puder ser comprovada, pare a frente afetada.

Use um processo por etapa com o backend compilado e a conexão `DATABASE_URL` injetada em ambiente privado. Na origem use conta de leitura. Nunca monte os dois bancos no mesmo executor.

1. `MALI_TRANSFER_ROLE=source node ops/mali-pilot/transfer.cjs capture DIR` gera `snapshot.json`. Guarde o resumo SHA-256 de maneira independente e confira a transferência privada do lote. O arquivo contém material confidencial, incluindo comentários. Não monte o lote no gateway.
2. `MALI_TRANSFER_ROLE=target node ops/mali-pilot/transfer.cjs plan DIR` usa leitura. Confira itens correspondentes e exclusivos, anexos ausentes, rascunhos, métricas úteis, agregados e comentários. Correspondência ambígua, edição divergente ou item novo na origem exige análise. Não sobrescreva o destino nem republique para reconstruir o histórico.
3. Compare também presença, tamanho e integridade dos arquivos em armazenamento próprio. A contagem de anexos não comprova o conteúdo. Guarde separadamente os originais ausentes, mudanças históricas de formato e capa, diferenças de papéis, avisos, recibos e auditoria. Este lote não importa chaves, jobs, notificações nem mudanças arbitrárias em conteúdo.
4. Faça nova captura e novo plano quando houver alterações na origem. Na janela de corte autorizada, assegure que os escritores concorrentes tenham sido coordenados e repita a conferência. Somente com aprovação, use `MALI_TRANSFER_ROLE=target node ops/mali-pilot/transfer.cjs apply DIR FINGERPRINT` com a assinatura exata do plano. A transação serializável insere diferenças compatíveis e pode repor o colaborador ausente em um rascunho de Instagram intacto sem revisão, sem convidar ninguém.
5. Verifique `index.json` e, quando houver, `missing-media.json`. A gravação dos arquivos é posterior à transação. Em falha de disco, confira primeiro o banco e gere novo plano em diretório novo. Repetir o plano com a mesma origem deve resultar em zero inserções e correções. Confirme que os itens próprios, as pausas e as filas permaneceram intactos.
6. Compare `node ops/mali-pilot/check-copy.cjs DIR` na base de destino e na restauração isolada do mesmo instante. Valide contagens, assinatura, permissões, relacionamentos e acesso de prova. A comparação inclui o conteúdo de publicações, comentários, métricas e agregados. Confira também titulares de concessões dinâmicas, revogações e autorizações sem token. Verifique também o acervo, os papéis, os cofres e as trilhas. Os totais sozinhos não provam recuperação.

### Ensaios reproduzíveis

Use a [política de banco descartável](../policies/test-database-safety.md). Com o backend compilado, execute em ambiente isolado com o esquema atual e dados sintéticos.

```sh
node --test ops/mali-pilot/*.spec.cjs
(cd ops/mali-pilot && python3 -B -m unittest test_binding test_routes)
MALI_FIXTURE_ONLY=true node ops/mali-pilot/verify-mcp.cjs
MALI_FIXTURE_ONLY=true node ops/mali-pilot/verify-transition.cjs
```

Os testes Python acima cobrem a transformação de rotas e os vínculos. A ponte depende também do código privado da instalação. Em outro ensaio sem rede, confira o hash da cópia revisada, gere a proposta com `prepare_routes.relay`, carregue a cópia como módulo de teste e execute `test_routes.verify_bridge(modulo)`. Confira assinatura, adulteração, conta de destino, duplicação, Stories, reinício e recibos. Não carregue código de terceiros sem revisão nem use a fila real.

Para o ensaio de restauração sintética, defina também `MALI_FIXTURE_RESTORE` com um diretório privado vazio ao executar o último teste. No contêiner PostgreSQL descartável, execute [verify-restore.sh](../../ops/mali-pilot/verify-restore.sh) como usuário sem privilégios, com `MALI_FIXTURE_ONLY=true`, socket local, banco de apoio `postqueen_qa` e usuário `qa`. Informe um nome novo no formato `restore_lote1_test`. O script restaura uma cópia completa de `mali_cutover_test` em um banco novo e compara esquema e dados. Compare também `before.json` com o resultado de `check-copy.cjs` apontado para o banco restaurado. Este script não aceita um backup real.

## Roteamento gradual e reversão

> Revisão em 2026-12-27T02:26:25Z

[prepare_routes.py](../../ops/mali-pilot/prepare_routes.py) só produz propostas. Execute `python3 -B ops/mali-pilot/prepare_routes.py ARQUIVO DIR SHA256 MUDANÇAS` sobre uma cópia privada íntegra da configuração original. Para a ponte, use apenas `relay`. Para o host, combine as opções já aprovadas entre `social`, `shares` e `direct`. Gere cada combinação a partir do mesmo original verificado. Uma divergência de configuração exige nova revisão.

- Confira o diff privado de `vhost_ssl.conf.next` ou `relay.py.next`, valide a sintaxe no ambiente equivalente e verifique uma rota por vez. Preserve os retornos em curso, o recebimento assinado, a validação do domínio e as páginas públicas. Nunca grave parâmetros OAuth em relatórios.
- A opção adicional `drain` requer as três opções do host e decisão posterior de retirada. Antes disso, confirme ausência de consumidores das rotas antigas, inclusive descoberta geral, `userinfo`, clientes estáticos e API pública. Conserve o domínio anterior enquanto for necessário para clientes instalados. Não redirecione indiscriminadamente requisições autenticadas.
- Em falha, impeça novas escritas apenas na frente afetada. Preserve diferenças, recibos e cópias. Restaure os artefatos, cofres e rotas anteriores aprovados. Confira a origem antes de devolver a ela a responsabilidade por uma rotina. Não restaure um banco sobre escritas posteriores. Concilie primeiro.
- Observe pelo menos um ciclo diário como recomendação operacional. Registre tráfego residual, falhas de acesso, atraso de coleta, duplicidades e mudanças de fila. A retirada do aplicativo antigo, dos volumes e da ponte não faz parte desta entrega.

## Separar clientes sem publicar

> Revisão em 2026-12-31T21:27:42Z

**Decisão de 31/12/2026.** Felipe autorizou separar as organizações externas, manter as marcas da equipe na organização de origem e configurar regras individuais. A entrega começa sem agendamento por aprovação e sem novos envios. Mantenha o serviço anterior e os fluxos pausados.

1. Confira o laboratório descartável pelo [guia de engenharia](../usage/engineering.md). Valide o [ensaio de migração](../../ops/mali-pilot/verify-brand-split.cjs) antes da janela. O arquivo de exemplo usa dados fictícios. Nunca carregue o exemplo no destino.
2. Identifique o banco, a revisão da API, o painel, os leitores de canais, os arquivos do gateway e os vínculos dos operadores. Registre contagens por marca, fila, reservas, recorrências, aprovações, automações e fluxos. Confira arquivos, mídia e associação entre perfis, canais e usuários. Pare se encontrar permissões inesperadas ou itens cruzados. A rotina atende o conjunto de tabelas conferido neste corte. Refaça o inventário se houver novos recursos.
3. Salve uma cópia recuperável do banco, da configuração e dos arquivos protegidos. Verifique a integridade, mantendo a chave separada. Prepare cópias dos vínculos dos leitores e do publicador com o novo identificador de organização. Preserve contas, perfis, canais, tokens e operadores. Compare os campos em memória. Mantenha as concessões OAuth e chaves da organização antiga limitadas a ela. Novas autorizações de clientes são independentes.
4. Suspenda os escritores do destino. Abra uma transação PostgreSQL serializável e aplique a [migração aditiva](../../libraries/nestjs-libraries/src/database/prisma/migrations/20261231210900_brand_review_rules/migration.sql) uma vez. Prepare as duas tabelas temporárias com as colunas definidas no [ensaio](../../ops/mali-pilot/fixtures/brand-split.sql). Carregue somente o plano privado revisado, com parâmetros. Cada linha de `move_plan` liga um perfil de origem a uma organização nova, com `undo=false`. Cada linha de `approval_seed` liga a marca à organização de destino, regra, revisores habilitados, proprietário e uma revisão UUID nova.
   Antes do corte, confira o índice privado de prévias antigas em `MALI_SHARED_LINKS`. Se estiver configurado, preserve os identificadores e atualize somente o vínculo de organização das marcas movidas em uma cópia verificável. Confira a cópia após reiniciar o gateway. Guarde o índice anterior para reversão. A reinicialização do gateway encerra sessões em memória.
5. Execute [split-brands.sql](../../ops/mali-pilot/split-brands.sql) na mesma transação. Compare as contagens e associações antes de confirmar. Um erro exige cancelar a transação. A operação conserva os identificadores das peças, os arquivos, a persona e o histórico. Ela atualiza também a chave composta das métricas e interrompe a troca se houver registros sem tratamento, pessoas desativadas ou chaves inesperadas. Confira separadamente chaves com escopo por organização e acessos de terceiros após o corte.
6. Mantenha `MALI_APPROVAL_AUTOSCHEDULE=false`. Inicie só os serviços do destino necessários para a troca. Confira a conta ativa, os dois seletores, a revisão por usuário, a separação entre abas e uma consulta de leitura pelos conectores. Compare totais e confirmações com a captura inicial. Em caso de falha, preserve os registros. A reversão usa o mesmo plano privado e `undo=true`, sem reaplicar a migração aditiva. Exige nova conferência de escritas e autorização aplicável. Só reverte vínculos intactos e desabilita as organizações que acabou de criar. Restaure os arquivos anteriores em conjunto.

A [confirmação final](../../libraries/nestjs-libraries/src/database/prisma/posts/brand-review.ts) só tenta agendar quando o operador autorizou a ativação, a entrega Instagram e a compatibilidade estão em produção, o armazenamento é local e a cobrança está desligada. O botão deve indicar o agendamento e a marca precisa de uma regra gerenciada. Há nova conferência de acesso, versão, convite, data, destino e arquivos. Uma decisão retida em `HELD` não entra na fila depois da ativação. Não há busca retroativa de aprovações. Interrupções em `VALIDATING` ou `NEEDS_ATTENTION` exigem conferir calendário, estado, histórico e recibos antes de qualquer ação.

## Fontes da marca e IA local

> Revisão em 2026-12-31T21:27:42Z

O [modelo de implantação](../../ops/mali-pilot/compose.brand.yaml) acrescenta um processo sem rede e sem porta pública. O socket pertence ao usuário do serviço, em diretório privado com modo 0700. Só a API recebe a montagem de leitura. Antes de iniciar, valide os arquivos baixados e as licenças. A configuração foi testada com [Qwen3 1.7B GGUF](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF) em Q8_0 e [llama.cpp](https://github.com/ggml-org/llama.cpp/releases/tag/b13876). Use uma cópia verificada como `modelo.gguf`, com `llama-server`, bibliotecas e licenças no diretório de modelo. Mantenha os pesos fora do Git. Verifique a saúde pelo socket e teste uma descrição fictícia sem salvá-la. Falha na inferência mantém o preenchimento manual disponível.

O [leitor web](../../ops/mali-pilot/studio-web.cjs) aceita apenas texto público em HTTPS, confere cada redirecionamento e não usa credenciais. A página autenticada de persona carrega o cliente do Google somente após o pedido de importação. A política de segurança dessa página permite o cliente, a janela de consentimento e a API do Drive. A conta Drive inicia a autorização no navegador com o identificador público `PILOT_GOOGLE_CLIENT_ID`. Confira origem, API Drive e consentimento de leitura no projeto Google. A [autorização](https://developers.google.com/identity/oauth2/web/guides/use-token-model) e a [exportação](https://developers.google.com/workspace/drive/api/guides/manage-downloads) dependem das políticas e permissões da conta escolhida. Não publique tokens nem resultados de uma análise de cliente. Um teste com transporte simulado cobre a seleção e a fronteira de dados. A validação de uma conta real exige consentimento separado.
