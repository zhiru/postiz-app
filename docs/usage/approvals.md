# Revisar no celular

> Revisão em 2027-01-01T14:08:00Z

A aprovação registra a decisão sobre uma versão da peça. Para testar, escolha uma marca de demonstração, conteúdo fictício em rascunho e um ambiente sem entrega externa.

## Encontrar a peça em Publicações

> Revisão em 2027-01-01T15:11:00Z

Entre em **Publicações** na marca desejada. A tela abre em **Cards** com até três por linha. **Lista** agrupa as peças por data. A opção **Calendário** volta à agenda. O número sobre a capa indica quantas mídias o carrossel contém. Abra a peça para conferir todas elas.

Em **Por página**, pesquise e escolha 6, 12, 24 ou 48. O valor inicial é 12 e o navegador guarda a escolha. Mude de página pelo topo ou pelo rodapé. Alterar a quantidade, o período, o estado, o canal ou a ordem volta ao início. Trocar entre cards e lista mantém o filtro e a página.

Os filtros continuam disponíveis enquanto a área de resultados mostra **Carregando publicações…**. Se a consulta falhar, use **Tentar novamente**. Se vier vazia, confira a marca, o período e os canais. Abrir a peça e fechar sem editar dispensa confirmação. A visualização não altera a aprovação nem a fila.

## Pela equipe

> Revisão em 2027-01-01T14:08:00Z

1. Escolha a **Organização do cliente** e depois a **Marca ativa**. Cada aba guarda sua própria seleção. Trocar de organização fecha a peça aberta. Em **Publicações**, confira a data e o canal. “Todos os canais” deve respeitar a marca.
2. Abra **Aprovações** e selecione a peça. Confira conta, legenda, formato, data e horário. Na revisão por link, confira se a permissão inclui aprovar ou somente comentar.
3. Abra a prévia. Se houver uma mídia indisponível ou a marca não coincidir, interrompa. Não gere outra autorização para contornar o erro.
4. Para uma revisão externa autorizada, use apenas o link da versão correta. Trate-o como privado. Não coloque o link em PR, documentação ou captura pública.

A [lista interna](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.repository.ts) de **Aprovações** usa a marca da aba. Em produção (`MALI_PRODUCTION=true` e `MALI_PILOT=false`), inclui rascunhos da marca ligados a canais ativos, inclusive lotes migrados. A data agrupa as peças, mesmo quando já passou. Com o agendamento pausado, a decisão mantém a peça em rascunho. A regra da marca define a ordem das etapas. O pedido de aprovação pelo link vale apenas para a peça compartilhada. Um link de comentários permite dar retorno sem acrescentar uma etapa. O piloto isolado continua usando o canal de teste de cada marca.

Se uma peça faltar, confira primeiro a marca, o estado **Rascunho** e o canal. A prévia aceita imagens ou um MP4 por peça. Todos os arquivos principais precisam estar disponíveis e cadastrados na mesma marca. A [revisão interna](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.service.ts) repete essa verificação ao salvar uma decisão. O [teste de regressão](../../libraries/nestjs-libraries/src/database/prisma/posts/pilot-reviews.spec.ts) cobre canais ativos, a perda de acesso à mídia e a aprovação por convite.

## Aprovar pelo editor

> Revisão em 2027-01-01T14:38:00Z

Quando basta uma pessoa e você está na lista, abra **Publicações**, confira a marca, a conta e a peça. Escolha publicar agora ou informe uma data futura e escolha agendar. Na confirmação, **Aprovar e publicar agora** ou **Aprovar e agendar** registra sua decisão para a versão exibida e reserva o envio na mesma operação. Cancelar mantém a peça intacta. A opção de aprovar sem enviar continua em **Aprovações**.

Quando há uma solicitação de aprovação ao cliente ou outra etapa obrigatória, conclua essa revisão em **Aprovações**. Alterações simultâneas da peça, da decisão ou da regra exigem nova conferência. Em caso de resposta incerta, consulte o calendário antes de repetir.

## Regra da marca

> Revisão em 2027-01-01T14:08:00Z

Em **Gestão da marca → Revisão do cliente → Aprovação e agendamento**, o proprietário escolhe pessoas com acesso ativo à organização e à marca. Confira o resumo antes de compartilhar a peça.

| Regra | Quem confirma |
| --- | --- |
| Manual | O agendamento continua separado da revisão. |
| Qualquer responsável pode aprovar | Uma pessoa da lista decide. Outra pessoa da mesma lista também pode confirmar o envio da versão aprovada. |
| Cliente opcional e aprovação final da equipe | Gere um link com permissão para aprovar quando a peça precisar de aval do cliente. A equipe só poderá concluir depois desse aval. Sem o pedido, a pessoa designada decide diretamente. |
| Equipe e responsável final | A primeira pessoa revisa. A segunda confirma. |
| Equipe e cliente | A equipe revisa. O cliente abre o link privado e confirma a mesma versão. |
| Escolha por peça | A revisão começa com o cliente como destino final. A pessoa designada pode assumir a decisão final antes de existir um pedido para o cliente. |

Os campos de cada etapa permitem incluir várias pessoas. Pesquise parte do nome, escolha a pessoa e repita para incluir outras. O botão com o nome remove essa pessoa da seleção. **Uma decisão por etapa basta.** Na regra em duas etapas internas, as listas devem ser disjuntas. Somente quem tem acesso à marca e à organização pode participar. Salvar outra regra exige novas decisões e fica bloqueado durante validação ou agendamento.

Pedir ajustes devolve a peça à revisão. Alterar e salvar o conteúdo, a data original ou a regra invalida a aprovação anterior. Um link vencido ou de versão anterior pode precisar de revogação em **Revisão do cliente**. Se o cliente já confirmou e o acesso foi revogado antes da decisão final, solicite nova revisão por link ou devolva a peça para ajustes.

## Publicar depois de aprovar

> Revisão em 2027-01-01T14:08:00Z

1. Com o agendamento automático pausado, **Aprovar e manter em rascunho** registra apenas a decisão. O botão do cliente nunca oferece envio direto.
2. Para um Instagram habilitado, uma pessoa designada confirma a publicação em outra ação. Na aprovação interna direta, **Publicar agora** pede confirmação da conta e do título. **Agendar** permite um horário futuro de Brasília, mesmo que a data original já tenha passado. As decisões em duas etapas ou por link preservam a data aprovada. Se ela passou, salve uma nova data e repita a revisão.
3. Confira a conta antes de confirmar. **Na fila** significa que o envio foi solicitado. Confira o resultado no calendário. Em caso de resposta incerta, verifique primeiro o estado da publicação. Uma nova decisão, edição ou troca de regra durante a confirmação exige atualizar a tela.

A [regra da marca](../../libraries/nestjs-libraries/src/database/prisma/posts/brand-review.ts) e a [reserva de envio](../../libraries/nestjs-libraries/src/database/prisma/studio/studio-instagram.service.ts) verificam o vínculo, os participantes e a versão. O pedido manual de uma peça aprovada em `/studio/instagram` só escolhe o momento. O servidor recupera a legenda, as mídias e os ajustes da versão aprovada. A opção de agendar na aprovação continua independente. Quando habilitada, vale para novas decisões finais que confirmam explicitamente um horário futuro. Nunca varre o histórico.

## Fechar o editor

> Revisão em 2027-01-01T14:08:00Z

O X e a tecla Esc usam a mesma [verificação de alterações](../../apps/frontend/src/components/new-launch/composer-changes.ts). Abrir e fechar o editor, mudar de aba ou navegar pelas mídias preserva a versão. Se houver uma edição pendente, confirme o descarte ou cancele para continuar. Restaurar os valores iniciais dispensa o aviso. A confirmação de publicação é independente.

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
