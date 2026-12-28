# Connecting an Instagram account

Search accounts returned by Meta by display name or Instagram username, with or without `@` and without requiring accents. Select an account, then save. Search does not request new permissions or discover accounts outside that authorization.

Save and Cancel remain outside the account list. Back to calendar exits without removing an existing channel. Public links use their configured return destination when available. Leaving prevents late responses from redirecting the browser again; it does not undo a save already submitted.

Cancelled or expired authorization, network failures and requests stalled for one minute show an error with a way back. The same OAuth code is never retried automatically. If saving cannot be confirmed, check the calendar before connecting again. Reloading step two requires restarting authorization because the account list is held in memory.

## Missing accounts

For Facebook Login, Meta must expose a Facebook Page linked to the professional Instagram account. Confirm the Page connection, the person's Page access and the accounts selected during authorization. Start a new connection from the calendar; preserve working channels.

When Meta returns a Facebook Page without a professional Instagram account, the picker shows that Page after the selectable accounts. If the account is already linked, check your Page access and Instagram permissions in Facebook Business. Otherwise, switch the Instagram account to Business or Creator and link it under **Page settings → Linked accounts → Instagram**. A new link can take up to 10 minutes to appear in a cached account list.

The dashboard uses the active profile when listing or saving a Page. Both account lists use the same authorization checks for reusable connections, including the restrictions after a channel transfer. A placeholder Page cannot be saved. The server accepts numeric account identifiers only and checks the Page association with Meta before saving.

[Meta documentation](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-login-for-instagram)

This update does not alter schema, synchronization, automations, webhooks or credential settings.

## Discovery performance and limits

Instagram metadata is expanded with each Facebook Page, avoiding a separate read per Instagram account. Business discovery still includes owned and client Pages and follows pagination, with at most four reads running together. Reconnection stops scanning after locating the required account. Neither account credentials nor provider selection are changed or cached by this optimization.

Missing metadata uses a bounded fallback. Reads keep their abort deadline while parsing the body and no fallback batches start after the existing overall discovery budget expires. Repeated pagination URLs are not followed again.

HTTP 429 and Meta application, user, Page and Instagram quota errors stop discovery and return a translated wait/reconnect message. The app does not automatically repeat OAuth or present a quota-truncated list as complete.

A deterministic test with 47 Businesses, 33 distinct accounts and 100ms per request drops from 129 reads / 9.7s to 96 reads / 2.6s. These are simulated timings, not a guaranteed Meta response time. Live speed still depends on Meta and its shared request limits.


## Selecionar várias contas com a autorização salva

Cada perfil guarda sua própria autorização pendente do Instagram via Facebook Business, mesmo quando a mesma pessoa administra várias páginas. Se o perfil mudar antes de salvar ou a autorização não estiver mais disponível, volte ao calendário e reinicie a seleção no perfil correto. A seleção em lote permanece na rota autenticada. Os convites públicos continuam aceitando uma única conta.

Em **Adicionar canal → Instagram**, escolha **Usar autorização de…**. A plataforma carrega as contas permitidas por essa autorização, com busca por nome/@. Marque várias e use **Conectar selecionadas**. Cada conta recebe um resultado; contas já conectadas ficam intactas. Em falha parcial, tente novamente apenas as que falharam. A lista é reaproveitada por até 10 minutos para reduzir consultas.

Use **Conectar ou renovar pela Meta** quando o acesso expirar/for revogado, precisar de outras permissões ou quiser usar outro usuário Meta. Não é necessário reabrir a Meta para cada conta já autorizada. A autorização deve pertencer ao mesmo perfil da plataforma; contas de outros perfis não são transferidas. O fluxo de convite público continua selecionando uma conta.

Após uma autorização nova, a seleção de usuários autenticados pode ser retomada/recarregada sem reapresentar o código OAuth descartável. Tokens ficam cifrados no servidor e nunca são gravados no navegador. A conexão em lote usa a identidade única organização/conta, não atualiza canais existentes e mantém o limite do plano. Uma autorização pendente sem posts é retirada da lista de canais somente após todas as seleções do lote concluírem e ao menos um canal novo guardar essa autorização; cada canal novo mantém o vínculo de renovação original.

Selecione até 50 contas por lote. Se o provedor limitar consultas ou o lote exceder o tempo de processamento, resultados pendentes são exibidos individualmente e podem ser tentados depois. Contas já concluídas não são recriadas.
