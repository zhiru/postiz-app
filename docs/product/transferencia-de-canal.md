# Transferência de canal no calendário

No **Calendário**, abra o menu do canal, escolha **Transferir canal**, selecione a organização e o perfil de destino e confirme a perda de acesso. Para mudar apenas a posição na barra lateral, use a opção de grupos.

A lista mostra os perfis ativos das organizações em que a pessoa é administradora ou superadministradora. O servidor confere as permissões nas duas organizações e o limite de canais do destino. A operação preserva o ID do canal. Depois da transferência, abra o perfil de destino para consultar o histórico e gerenciar o canal.

## O que acompanha o canal

- A conexão e os tokens permanecem no mesmo registro. As duas configurações precisam resolver o mesmo cliente OAuth, segredo e instância do provedor. A autorização de um canal transferido entre organizações não fica disponível para descobrir ou conectar outras contas.
- Posts, agendamentos, recorrências, métricas, eventos de status e automações do canal passam ao destino. As referências de mídia são copiadas para a biblioteca de destino, incluindo capas e anexos de mensagens. A biblioteca original continua disponível aos demais canais.
- Ao mudar de organização, a caixa de comentários acompanha o canal. Os comentários de revisão preservam o texto e perdem os identificadores dos autores e os dados pessoais de convidados. Os links de revisão anteriores são revogados e a prévia pública por ID deixa de funcionar para os posts transferidos. No destino, **Copiar link do post** abre os links de revisão para quem pode editar. Gere um novo link para compartilhar a revisão.
- Etiquetas, grupos de clientes, webhooks e o histórico de entregas ficam na organização original. As associações com o canal transferido são removidas. Confira as assinaturas de eventos do perfil de destino antes de confirmar.

## Quando a transferência é recusada

- A conta já consta no destino, inclusive em um registro removido, ou o plano não tem uma vaga.
- O canal precisa de reconexão ou de concluir a autorização. O aplicativo OAuth ou a instância é diferente.
- Há uma sincronização, automação em execução, publicação na fila vencida ou a até dois minutos do envio, recorrência próxima do disparo ou operação externa com resultado incerto. Confira a operação original antes de tentar de novo.
- Há regra de repostagem vinculada, autorização rotativa compartilhada, pedido, feed ativo, mídia necessária indisponível ou outra dependência compartilhada. Um webhook restrito somente a esse canal também impede a mudança, pois remover o último vínculo passaria a assinar todos os canais.

Se a conexão cair durante a confirmação, confira o canal na origem e no destino. Uma falha antes da conclusão da transação reverte as mudanças. Se a operação já tiver terminado, a repetição na origem não encontra mais o canal. Não crie um novo agendamento para repetir a transferência.

## Contrato e implantação

`GET /integrations/:id/transfer-destinations` retorna somente IDs e nomes das organizações e dos perfis administráveis. `PUT /integrations/:id/profile` aceita `profileId` e, para mudar de organização, `organizationId`. O usuário e a organização de origem vêm da sessão. O retorno de sucesso contém apenas o ID do canal.

Aplique primeiro a alteração aditiva do schema Prisma, incluindo a tabela `IntegrationTransfer`, e gere o cliente atualizado. Atualize todos os workers de publicação e renovação antes de habilitar a nova API e o calendário. A tabela registra a saída do canal de cada organização na mesma transação que muda os dados. Somente as atividades de workflows correspondentes podem seguir a mudança de proprietário. As execuções existentes mantêm IDs, temporizadores e filhos recorrentes. Não há cancelamento e recriação de workflows.

## Verificação local

1. Use um PostgreSQL de teste em `localhost` ou `127.0.0.1`, com banco vazio chamado `postiz_test_93`. Configure `DATABASE_URL` para esse banco. Na raiz, execute `pnpm exec prisma db push --schema libraries/nestjs-libraries/src/database/prisma/schema.prisma`.
2. Execute `RUN_CHANNEL_TRANSFER_TEST=1 pnpm exec jest --config libraries/nestjs-libraries/jest.config.ts --runInBand --runTestsByPath libraries/nestjs-libraries/src/database/prisma/integrations/integration.organization-transfer.integration.spec.ts`. A suíte cria dados temporários e simula uma falha na última escrita. Confira a reversão, a nova tentativa, o isolamento da origem e a rotação de tokens sintéticos.
3. Execute `pnpm exec jest --config apps/orchestrator/jest.config.ts --runInBand --runTestsByPath apps/orchestrator/src/activities/post.activity.spec.ts`. O teste do workflow V114 simula a transferência durante a espera e verifica um envio por horário com provedor simulado.
4. Execute `pnpm exec jest --selectProjects frontend --runInBand --runTestsByPath apps/frontend/src/components/launches/menu/transfer.profile.modal.jest.spec.ts`. Verifique também a confirmação nos dois idiomas do calendário. A troca de organização deve apagar a escolha de perfil e a confirmação anterior.
