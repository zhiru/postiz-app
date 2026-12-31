# Revisar no celular

> Revisão em 2026-12-31T21:26:13Z

A aprovação registra a decisão sobre uma versão da peça. Para testar, escolha uma marca de demonstração, conteúdo fictício em rascunho e um ambiente sem entrega externa.

## Pela equipe

> Revisão em 2026-12-31T21:26:13Z

1. Escolha a **Organização do cliente** e depois a **Marca ativa**. Cada aba guarda sua própria seleção. Trocar de organização fecha a peça aberta. Em **Publicações**, confira a data e o canal. “Todos os canais” deve respeitar a marca.
2. Abra **Aprovações** e selecione a peça. Confira conta, legenda, formato, data e horário. Na revisão por link, confira se a permissão inclui aprovar ou somente comentar.
3. Abra a prévia. Se houver uma mídia indisponível ou a marca não coincidir, interrompa. Não gere outra autorização para contornar o erro.
4. Para uma revisão externa autorizada, use apenas o link da versão correta. Trate-o como privado. Não coloque o link em PR, documentação ou captura pública.

A [lista interna](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.repository.ts) de **Aprovações** usa a marca da aba. Em produção (`MALI_PRODUCTION=true` e `MALI_PILOT=false`), inclui rascunhos da marca ligados a canais ativos, inclusive lotes migrados. A data agrupa as peças, mesmo quando já passou. Com o agendamento pausado, a decisão mantém a peça em rascunho. Quando há um pedido de aprovação do cliente, a equipe conclui a etapa interna e o cliente decide pelo link privado. Um convite pendente impede trocar a etapa final para a equipe. O piloto isolado continua usando o canal de teste de cada marca.

Se uma peça faltar, confira primeiro a marca, o estado **Rascunho** e o canal. A prévia aceita imagens ou um MP4 por peça. Todos os arquivos principais precisam estar disponíveis e cadastrados na mesma marca. A [revisão interna](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.service.ts) repete essa verificação ao salvar uma decisão. O [teste de regressão](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.spec.ts) cobre canais ativos, a perda de acesso à mídia e a aprovação por convite.

## Regra da marca

> Revisão em 2026-12-31T21:26:13Z

Em **Gestão da marca → Revisão do cliente → Aprovação e agendamento**, o proprietário escolhe pessoas com acesso ativo à organização e à marca. Confira o resumo antes de compartilhar a peça.

| Regra | Quem confirma |
| --- | --- |
| Manual | O agendamento continua separado da revisão. |
| Final da equipe | Uma pessoa designada aprova a versão. |
| Equipe e responsável final | A primeira pessoa revisa. A segunda confirma. |
| Equipe e cliente | A equipe revisa. O cliente abre o link privado e confirma a mesma versão. |
| Escolha por peça | A revisão começa com o cliente como destino final. A pessoa designada pode assumir a decisão final antes de existir um pedido para o cliente. |

A revisão interna ainda pendente de outra pessoa fica registrada no histórico. Pedir ajuste devolve a peça à revisão interna. Alterar a peça, o horário ou a regra invalida o aval anterior. Uma versão com horário vencido ou a menos de um minuto do envio exige novo horário e nova revisão.

Com o agendamento pausado, a opção é **Aprovar e manter em rascunho**. A ativação posterior não processa o histórico. Somente **Aprovar e agendar** em uma nova confirmação habilitada pode reservar um horário futuro para o Instagram. Verifique a confirmação e o calendário. Em caso de erro, confira os arquivos, canal e horário antes de tentar de novo. A [regra no servidor](../../libraries/nestjs-libraries/src/database/prisma/posts/brand-review.ts) controla a transição mesmo em outra aba.

## Importar materiais da marca

> Revisão em 2026-12-31T21:26:13Z

Em **Gestão da marca → Persona e documentos → Preencher com IA**, confira a marca indicada no topo. Inclua até seis fontes, contando os documentos já salvos e, se quiser, as cinco publicações recentes. A busca exclui rascunhos, publicações excluídas e outras marcas.

- **Link público** lê o texto de uma página HTTPS sem login. Evite links assinados. Páginas que dependem de JavaScript podem trazer pouco texto.
- **Google Drive** recebe o link de um arquivo ou pasta. Escolha uma conta que possa ler o material e autorize a leitura. Na pasta, selecione cada arquivo entre os compatíveis dos 100 itens mais recentes. A leitura dispensa navegar em subpastas. O navegador exporta documentos, apresentações e a primeira aba de planilhas. O token de leitura fica na aba por até cinco minutos depois da seleção. Desconectar descarta a seleção local. Para revogar o consentimento, use sua conta Google.
- **Arquivos deste dispositivo** aceita PDF com texto, Markdown, TXT e CSV de até 10 MB. Use esta opção também para arquivos do Drive sincronizados. Digitalizações sem camada de texto precisam de transcrição.

Expanda a fonte para conferir o texto. **Salvar esta fonte na base de conhecimento** grava a amostra de até 16 mil caracteres como texto. Para guardar um documento maior, use o envio normal na base. A análise local divide até 1.650 caracteres entre as fontes. Em textos longos, dá prioridade à apresentação, às informações da marca e às restrições explícitas. Confira os trechos usados e o original. Se a análise falhar, as fontes permanecem na tela para uma nova tentativa. Ela não executa instruções do material. Trate cada sugestão como hipótese e confira restrições, preços e contatos no original.

Marque os campos que deseja aproveitar. Campos preenchidos começam desmarcados. **Preencher campos selecionados** altera o formulário aberto. Use **Salvar voz da marca** para gravar. Se a análise falhar, os campos salvos permanecem intactos. Veja a [implementação da análise](../../libraries/nestjs-libraries/src/database/prisma/studio/brand-analysis.ts) e os [testes de fontes](../../libraries/nestjs-libraries/src/database/prisma/studio/brand-analysis.spec.ts).

## Na prévia

> Revisão em 2026-12-26T12:04:47Z

- **Carrossel** — percorra todas as mídias. Veja se a capa abre primeiro, se o texto está legível e se a ordem da história faz sentido.
- **Reel** — reproduza o vídeo. Confira capa, corte vertical, final e correspondência da legenda com a imagem.
- **Decisão** — comente, peça ajustes ou aprove se a ação estiver liberada. Reabra a peça e confirme que o histórico contém a decisão. Evite repetir a ação se não houver resposta.

## Após uma alteração

> Revisão em 2026-12-26T12:04:47Z

Se o link aparecer desatualizado, expirado ou revogado, volte à equipe para conferir a versão atual. Editar e depois desfazer a edição pode exigir nova aprovação. No envio do feed, a [verificação da versão](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-instagram.service.ts) também considera a data e a ordem das mídias.

Uma peça que já estava na fila precisa de conferência própria do agendamento. Comentários ou aprovação não são confirmação de cancelamento. Para o teste sem envio, termine em **Rascunho** e confira que a fila não cresceu. Consulte os [testes de revisão](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-review.spec.ts).
