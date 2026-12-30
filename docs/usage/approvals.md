# Revisar no celular

> Revisão em 2026-12-30T16:09:15Z

A aprovação registra a decisão sobre uma versão da peça. Para testar, escolha uma marca de demonstração, conteúdo fictício em rascunho e um ambiente sem entrega externa.

## Pela equipe

> Revisão em 2026-12-30T16:09:15Z

1. Em **Marca ativa**, selecione a marca. Em **Publicações**, confira a data e o canal. “Todos os canais” deve respeitar a marca.
2. Abra **Aprovações** e selecione a peça. Confira conta, legenda, formato, data e horário. Na revisão por link, confira se a permissão inclui aprovar ou somente comentar.
3. Abra a prévia. Se houver uma mídia indisponível ou a marca não coincidir, interrompa. Não gere outra autorização para contornar o erro.
4. Para uma revisão externa autorizada, use apenas o link da versão correta. Trate-o como privado. Não coloque o link em PR, documentação ou captura pública.

A [lista interna](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.repository.ts) de **Aprovações** usa a marca da aba. Em produção (`MALI_PRODUCTION=true` e `MALI_PILOT=false`), inclui rascunhos da marca ligados a canais ativos, inclusive lotes migrados. A data agrupa as peças, mesmo quando já passou. Aprovar mantém o rascunho fora da fila. Se houver um convite de aprovação ainda não revogado, o cliente decide pelo link. A equipe pode comentar sem substituir o aval do cliente. O piloto isolado continua usando o canal de teste de cada marca.

Se uma peça faltar, confira primeiro a marca, o estado **Rascunho** e o canal. A prévia aceita imagens ou um MP4 por peça. Todos os arquivos principais precisam estar disponíveis e cadastrados na mesma marca. A [revisão interna](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.service.ts) repete essa verificação ao salvar uma decisão. O [teste de regressão](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.spec.ts) cobre canais ativos, a perda de acesso à mídia e a aprovação por convite.

## Na prévia

> Revisão em 2026-12-26T12:04:47Z

- **Carrossel** — percorra todas as mídias. Veja se a capa abre primeiro, se o texto está legível e se a ordem da história faz sentido.
- **Reel** — reproduza o vídeo. Confira capa, corte vertical, final e correspondência da legenda com a imagem.
- **Decisão** — comente, peça ajustes ou aprove se a ação estiver liberada. Reabra a peça e confirme que o histórico contém a decisão. Evite repetir a ação se não houver resposta.

## Após uma alteração

> Revisão em 2026-12-26T12:04:47Z

Se o link aparecer desatualizado, expirado ou revogado, volte à equipe para conferir a versão atual. Editar e depois desfazer a edição pode exigir nova aprovação. No envio do feed, a [verificação da versão](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-instagram.service.ts) também considera a data e a ordem das mídias.

Uma peça que já estava na fila precisa de conferência própria do agendamento. Comentários ou aprovação não são confirmação de cancelamento. Para o teste sem envio, termine em **Rascunho** e confira que a fila não cresceu. Consulte os [testes de revisão](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-review.spec.ts).
