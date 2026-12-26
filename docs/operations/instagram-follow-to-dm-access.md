# Follow to DM — preparação e acompanhamento do acesso

## Solicitação existente

Já existe um [pedido de avaliação do Chat NeuralTalk na comunidade da Meta](https://developers.facebook.com/community/threads/1773315837169860/).
O [registro na issue #71](https://github.com/zhiru/postiz-app/issues/71#issuecomment-6580472102)
identifica esse tópico como o canal original. Consulte a conversa antes de qualquer
contato. A ausência de e-mail ou de protocolo no suporte não justifica outro pedido.

Na consulta pública de 26/12/2026, a página mostrou a pergunta original, sem
resposta visível que confirmasse a liberação. A [referência de webhooks do Instagram](https://developers.facebook.com/docs/graph-api/webhooks/reference/instagram/)
exibiu a versão v27.0 e não listou um evento de novo seguidor. O [guia de mensagens com Instagram Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/)
descreve conversas iniciadas por mensagem do usuário. Essas fontes públicas não
confirmam a elegibilidade do app para o beta restrito.

## Estado da preparação

O gatilho `new_follower` permite preparar e salvar um grafo no editor visual.
**Não recebe eventos de seguidores e não envia mensagens.** A ativação permanece
bloqueada no backend e no painel, inclusive quando o cliente tenta alterar o
status diretamente. Não existe variável de ambiente para contornar o bloqueio.

Na consulta ao painel registrada em 02/11/2026, o app Chat NeuralTalk
(747165607585964) não apresentava evento de novo seguidor na lista de webhooks e
a tela de Unified Login não mostrava configuração compatível. Verificar se um
contato já segue a conta após uma interação é uma operação distinta.

No canvas atual, o nó TRIGGER usa
`{"triggerType":"new_follower","executionVersion":2}`. Cada caminho precisa
de uma mensagem de abertura em texto (SEND_DM) antes de uma espera por resposta
(por exemplo, DELAY com `{"mode":"reply","timeoutHours":24}`). A validação exige
uma resposta antes de novos envios de texto ou mídia. A Meta ainda precisa
confirmar as regras do beta. Após a liberação, será necessário implementar e
testar o evento e o envio inicial conforme a documentação oficial, em novo
workflow versionado.

Se o rótulo antigo ou a configuração indicar `new_follower`, o servidor grava
os dois campos como `new_follower` ao salvar o rascunho. A lista e o editor do
painel reconhecem o rótulo anterior. Use o editor visual para alterar essa
preparação, pois a edição rápida não aceita esse tipo de fluxo. Uma resposta a Story
em um campo conflitante não abre a janela de mensagens.

O servidor seleciona V2 ao salvar essa preparação, exige fluxo pausado/rascunho,
recusa ativar e exclui o tipo das entradas de comentário, Story e resposta de DM.
O serviço de envio V2 também bloqueia preparações mesmo se o status no banco
estiver incorretamente ACTIVE. Campos do grafo não são credenciais. Não há
migração, mudança de callback nem alteração automática das contas existentes.

## Como acompanhar

1. Confira a resposta no tópico existente e registre na [issue #71](https://github.com/zhiru/postiz-app/issues/71)
   a fonte, a data e as condições de acesso que a Meta confirmar. Não inclua tokens,
   App Secret, conversas ou dados de seguidores.
2. Verifique no [painel do app](https://developers.facebook.com/apps/747165607585964/dashboard/)
   se o acesso se aplica ao app, à empresa ou a contas profissionais específicas.
   Uma permissão geral de mensagens ou a elegibilidade em outro serviço não basta.
3. Antes de habilitar o gatilho, obtenha o contrato oficial do evento e do envio
   inicial. Verifique assinatura, identificação do destinatário, reentregas,
   limites, consentimento e janela de mensagens. Caso falte algum dado, peça
   esclarecimento no próprio atendimento.
4. Confirme se há contas de teste oficiais. Só configure o Unified Login em uma
   integração isolada após revisar os requisitos. Preserve callbacks, assinaturas,
   roteamento de conversas e conexões das automações ativas.

## Evidências e aceite futuro

- [Issue #71](https://github.com/zhiru/postiz-app/issues/71)
- [Meta Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/)
- [Manychat Follow to DM beta](https://help.manychat.com/en/articles/17741911-follow-to-dm-on-instagram-say-hi-to-new-followers-beta)

Só remover o bloqueio após contrato e entitlement oficiais verificados. O aceite
precisa provar evento autenticado, isolamento de organização/perfil, deduplicação,
limites, opt-in, cancelamento e ausência de impacto nas automações originais.
Não usar aumento do contador de seguidores como identidade/evento de um seguidor.
