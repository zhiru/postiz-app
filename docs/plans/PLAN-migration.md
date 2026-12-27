# Migração para o Mali Posts

**Estado em 27 de dezembro de 2026 (UTC) — em andamento.** Felipe responde pelo aceite e a Mali (`hermes-agent`) executa o escopo autorizado. A frente de trabalho é `codex/postqueen-3.6.204-mali`. O destino é o Mali Posts. A instalação Postiz anterior deve continuar funcionando durante a transição.

## Critérios de aceite

| Frente | O que conferir | Evidência segura |
| --- | --- | --- |
| Conteúdo | Relacionar marca, canal, versões, rascunhos, mídia, comentários e métricas. | Comparação agregada e lista privada de itens sem original. |
| ChatGPT | Identificar o destino com leitura autenticada, respeitar papéis e recusar publicação pelo conjunto do estúdio. | Consulta real sem envio e testes de escrita exclusivamente em ambiente isolado. |
| Instagram | Confirmar leitura de conta e campos inscritos, receber eventos assinados e preservar pausas. | Verificação por conta e ensaios negativos sem resposta real. |
| NeuralTalk | Confirmar marca, caixa e capacidade. Impedir envio sem confirmação e preservar recibos. | Consulta autorizada e teste simulado de falhas e repetição. |
| Continuidade | Preservar o serviço anterior, impedir tarefas duplicadas e manter o retorno possível. | Estados e versões antes e depois, com horário de observação. |

## Progresso e limites

Consulte o [registro da entrega de 26 de dezembro](../activities/ACTIVITY-20261226-channels.md). O ChatGPT conectado passou a consultar o destino. O teste verificou o calendário por marca e as automações pausadas. Os canais de Instagram responderam às consultas de mídia e inscrição. A caixa autorizada do NeuralTalk respondeu à listagem de destinos.

O aceite de leitura não abrange publicação nem resposta a clientes. A [etapa das 25 ferramentas](../activities/ACTIVITY-20261226-chatgpt-tools.md) completa os 43 nomes no [contrato do conector](../integrations/INTEGRATION-chatgpt.md). A execução de ações sensíveis depende de autorização específica. Pesquisa externa e geração dependem de provedor compatível e liberação de créditos. Ainda há mídias históricas sem original recuperável e integrações sujeitas a liberação externa. O [procedimento de troca](../operations/RUNBOOK-release.md) define o que conferir em uma nova etapa.

Permanecem fora desta etapa o TikTok, o SSO individual, disparos reais e o desligamento do serviço anterior. As regras importadas continuam pausadas. Uma conexão que depende de autorização ou cota externa deve permanecer identificada como pendente. Mantenha a lista de arquivos irrecuperáveis e os identificadores de contas em registro privado.

## Condições para retirar a dependência da origem

A [entrega das seis frentes](../activities/ACTIVITY-20261227-transition.md) traz procedimentos e testes isolados. O [roteiro de transição](../operations/RUNBOOK-transition.md) descreve as etapas de operação, os limites e a reversão.

| Frente | Preparado e ensaiado | Evidência ainda necessária no ambiente autorizado |
| --- | --- | --- |
| Acessos | Concessão local com PKCE, isolamento e recusa de concessões importadas após a troca. | Consentimentos por titular e recusa de acesso revogado sem a origem. |
| Cliente do agente | Identificação do consumidor da rota direta, cliente de autorização e conferência exata das marcas. | Mudar a conexão autorizada e conferir uma chamada efetiva sem usar a chave antiga. |
| Canais e ponte | Proposta de credencial cifrada, rotas graduais, simulação de retorno e recibos de eventos. | Conferir consentimento e cota por canal e acompanhar a ponte compartilhada sem duplicação. |
| Rotinas | Coleta manual delimitada, diagnóstico de validade e resumos locais. | Escolher um único executor para cada rotina mantida e decidir o destino da renovação e do correio. |
| Links | Correspondência dos IDs nos dois ambientes e prévia com autenticação e controle por marca. | Validar a mudança de acesso dos links compartilhados e testar links autorizados e expirados no celular. |
| Dados e recuperação | Plano de diferenças, recusa de conflitos e restauração sintética com vínculos. | Refazer a conciliação final, conferir os arquivos ausentes e restaurar cópia protegida real em ambiente isolado. |

## Próxima decisão

Antes de propor a retirada do legado, conferir as dependências de revogação OAuth, os canais ainda ligados à origem, novos dados recebidos durante a transição e o retorno possível. Felipe decide o encerramento separadamente. Atualize o [catálogo](../catalog/records.md) após cada entrega verificada.
