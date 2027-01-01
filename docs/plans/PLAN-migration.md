# Migração para o Mali Posts

> Revisão em 2027-01-01T15:34:00Z

**Migração em andamento.**

O responsável pelo produto decide o aceite e a Mali (`hermes-agent`) executa o escopo autorizado. A frente de trabalho é `codex/postqueen-3.6.204-mali`. O destino é o Mali Posts. A instalação Postiz anterior deve continuar funcionando durante a transição.

## Critérios de aceite

| Frente | O que conferir | Evidência segura |
| --- | --- | --- |
| Conteúdo | Relacionar marca, canal, versões, rascunhos, mídia, comentários e métricas. | Comparação agregada e lista privada de itens sem original. |
| ChatGPT | Identificar o destino com leitura autenticada, respeitar papéis e recusar publicação pelo conjunto do estúdio. | Consulta real sem envio e testes de escrita exclusivamente em ambiente isolado. |
| Instagram | Confirmar leitura de conta e campos inscritos, receber eventos assinados e preservar pausas. | Verificação por conta e ensaios negativos sem resposta real. |
| NeuralTalk | Confirmar marca, caixa e capacidade. Impedir envio sem confirmação e preservar recibos. | Consulta autorizada e teste simulado de falhas e repetição. |
| Continuidade | Preservar o serviço anterior, impedir tarefas duplicadas e manter o retorno possível. | Estados e versões antes e depois, com horário de observação. |

## Progresso e limites

> Revisão em 2027-01-01T15:34:00Z

Na conferência de 1º de janeiro, o painel e a API usavam a revisão `e4af995`. Em [Publicações e aprovações](../usage/approvals.md), foram conferidos filtros, páginas distintas, cards em larguras de celular e computador e fechamento sem edição. O conector retornou os canais das marcas consultadas separadamente. Os fluxos estavam pausados e as filas de publicação estavam vazias nas duas instalações.

O fluxo de aprovar e publicar pelo editor foi testado com dados fictícios em ambiente isolado. O teste em produção se limitou a consultar dados e conferir a interface, sem aprovar, agendar ou enviar conteúdo. Uma aprovação em **Aprovações** continua separada da decisão de publicar enquanto o agendamento automático estiver pausado.

Consulte o [registro da entrega de 26 de dezembro](../activities/ACTIVITY-20261226-channels.md). O ChatGPT conectado passou a consultar o destino. O teste verificou o calendário por marca e as automações pausadas. Os canais de Instagram responderam às consultas de mídia e inscrição. A caixa autorizada do NeuralTalk respondeu à listagem de destinos.

O aceite de leitura não abrange publicação nem resposta a clientes. A [etapa das 25 ferramentas](../activities/ACTIVITY-20261226-chatgpt-tools.md) completa os 43 nomes no [contrato do conector](../integrations/INTEGRATION-chatgpt.md). A execução de ações sensíveis depende de autorização específica. Pesquisa externa e geração dependem de provedor compatível e liberação de créditos. Ainda há mídias históricas sem original recuperável e integrações sujeitas a liberação externa. O [procedimento de troca](../operations/RUNBOOK-release.md) define o que conferir em uma nova etapa.

Permanecem fora desta etapa o TikTok, o SSO individual, disparos reais e o desligamento do serviço anterior. As regras importadas continuam pausadas. Uma conexão que depende de autorização ou cota externa deve permanecer identificada como pendente. Mantenha a lista de arquivos irrecuperáveis e os identificadores de contas em registro privado.

## Condições para retirar a dependência da origem

> Revisão em 2027-01-01T15:34:00Z

A [entrega das seis frentes](../activities/ACTIVITY-20261227-transition.md) traz procedimentos e testes isolados. O [roteiro de transição](../operations/RUNBOOK-transition.md) descreve as etapas de operação, os limites e a reversão.

| Frente | Verificação realizada | O que falta para o corte |
| --- | --- | --- |
| Acessos | Há autorizações nativas e importadas. A revogação destas ainda depende da origem. | Obter consentimento de cada titular que precise seguir conectado e conferir a recusa de acessos revogados antes de retirar a consulta antiga. |
| Cliente do agente | O perfil principal usa a rota dinâmica do destino. Há perfis de cliente na rota de compatibilidade. | Autorizar cada perfil na organização correspondente, conferir a lista exata de marcas e testar pelo agente antes de trocar a rota direta. Não reutilizar uma credencial da equipe. |
| Canais e ponte | Propostas privadas de rota geradas. A cópia da ponte passou no [ensaio sem rede](../../ops/mali-pilot/test_routes.py) de assinatura, adulteração, conta, Stories e duplicação após reinício. | Validar retornos por provedor, autorizar a troca compartilhada e conferir recibos reais, pendências e duplicações. |
| Rotinas | A origem ainda executa as rotinas periódicas. As coletas do destino permanecem sem escrita automática. | Definir o responsável pelas coletas, renovação e correio. Parar cada executor anterior antes de iniciar o substituto. |
| Links | A comparação privada de referências não apontou colisão no recorte. O material de revisão contém vínculos pendentes e não pode ser instalado como índice. | Confirmar os canais históricos e o acesso autenticado com os responsáveis, regenerar o índice pelo procedimento e testar sessão, marca e expiração. |
| Dados e recuperação | Antes da atualização do editor, as cópias protegidas dos dois bancos foram restauradas em ambiente isolado. A contagem e o resumo dos registros de cada tabela pública coincidiram com a respectiva captura. Há mídias sem original e diferenças em comentários e métricas. | Repetir a captura na janela de troca. Distinguir medidas de registros sem permissão, validar os vínculos e conciliar apenas diferenças autorizadas. Preservar os itens exclusivos do destino. |

## Próxima decisão

> Revisão em 2027-01-01T15:34:00Z

Antes de propor a retirada do legado, conferir as dependências de revogação OAuth, os canais ainda ligados à origem, novos dados recebidos durante a transição e o retorno possível. Felipe decide o encerramento separadamente. Atualize o [catálogo](../catalog/records.md) após cada entrega verificada.
