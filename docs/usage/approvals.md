# Revisar no celular

> Revisão em 2026-12-26T12:04:47Z

A aprovação registra a decisão sobre uma versão da peça. Para testar, escolha uma marca de demonstração, conteúdo fictício em rascunho e um ambiente sem entrega externa.

## Pela equipe

> Revisão em 2026-12-26T12:04:47Z

1. Em **Marca ativa**, selecione a marca. Em **Publicações**, confira a data e o canal. “Todos os canais” deve respeitar a marca.
2. Abra **Aprovações** e selecione a peça. Confira conta, legenda, formato, data e horário. Na revisão por link, confira se a permissão inclui aprovar ou somente comentar.
3. Abra a prévia. Se houver uma mídia indisponível ou a marca não coincidir, interrompa. Não gere outra autorização para contornar o erro.
4. Para uma revisão externa autorizada, use apenas o link da versão correta. Trate-o como privado. Não coloque o link em PR, documentação ou captura pública.

## Na prévia

> Revisão em 2026-12-26T12:04:47Z

- **Carrossel** — percorra todas as mídias. Veja se a capa abre primeiro, se o texto está legível e se a ordem da história faz sentido.
- **Reel** — reproduza o vídeo. Confira capa, corte vertical, final e correspondência da legenda com a imagem.
- **Decisão** — comente, peça ajustes ou aprove se a ação estiver liberada. Reabra a peça e confirme que o histórico contém a decisão. Evite repetir a ação se não houver resposta.

## Após uma alteração

> Revisão em 2026-12-26T12:04:47Z

Se o link aparecer desatualizado, expirado ou revogado, volte à equipe para conferir a versão atual. Editar e depois desfazer a edição pode exigir nova aprovação. No envio do feed, a [verificação da versão](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-instagram.service.ts) também considera a data e a ordem das mídias.

Uma peça que já estava na fila precisa de conferência própria do agendamento. Comentários ou aprovação não são confirmação de cancelamento. Para o teste sem envio, termine em **Rascunho** e confira que a fila não cresceu. Consulte os [testes de revisão](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-review.spec.ts).
