# Migração das 25 ferramentas do ChatGPT em 26 de dezembro de 2026

Felipe autorizou completar o conector, enviar a revisão à mesma branch e implantar no Mali Posts. A instalação anterior deve continuar disponível. A autorização preserva as pausas e exclui publicação, envio de mensagens, remoção de conteúdo real e consumo de créditos.

## Critério de aceite

O [plano da migração](../plans/PLAN-migration.md) usa o [catálogo do ChatGPT](../integrations/INTEGRATION-chatgpt.md) como referência. A primeira etapa entregou 18 ferramentas. Esta acrescenta 25, com os mesmos nomes esperados pelo cliente. A descoberta sozinha não demonstra o funcionamento de cada ação.

| Prova | Resultado no ambiente isolado |
| --- | --- |
| [Descoberta e autorização](../../ops/mali-pilot/verify-mcp.cjs) | A verificação dos 43 nomes falhou na base de 18. A versão ampliada passou no servidor MCP com OAuth e PKCE, incluindo os dois formatos de chamada. |
| [Dados e efeitos](../../ops/mali-pilot/verify-studio-tools.cjs) | As 25 operações passaram pela API do conector sobre PostgreSQL descartável. A prova cobre duas organizações, duas marcas no mesmo espaço, revisão de permissões, versão desatualizada, prévia de lote, repetição, sessão de upload e criação de regra pausada. A fila ficou vazia. |
| [Mídia e provedores](../../ops/mali-pilot/studio-outlet.spec.cjs) | Os testes usam sockets, arquivos sintéticos e respostas simuladas. Verificam isolamento de credenciais e escopo, tamanho, redirecionamentos, estados de geração e falha sem nova cobrança ou exclusão. O seletor roda em um DOM de teste. |

A revisão independente apontou quatro ajustes. O teste confirma que o comprovante do seletor fica fora do conteúdo visível ao modelo, inclusive no protocolo anterior. Também confere as proporções das imagens geradas, o tratamento de títulos e cupons numéricos como texto e a proteção contra nova cobrança depois de uma mudança de estilo da marca.

## Operação e recuperação

- Compare o pacote com a revisão aprovada e confira a cópia de segurança. A [configuração dos serviços](../../ops/mali-pilot/compose.channels.yaml) separa a API, o acesso às contas e a importação de URLs. Nenhuma alteração estrutural no banco é necessária.
- Concilie somente comprovantes históricos com correspondência única de canal e publicação. Valide a identidade na rede, a marca e os dados da peça. Preserve o registro local. Em caso de dúvida, interrompa a conciliação do item e nunca envie outra solicitação de exclusão para verificar.
- No destino, confira o inventário autenticado, a consulta por marca, as pausas e a ausência de novos envios. Confira a continuidade da instalação anterior e da revogação de acessos importados. Mantenha os identificadores e as evidências operacionais no registro privado.
- Para retornar à versão anterior, siga o [procedimento de entrega](../operations/RUNBOOK-release.md). Restaure apenas os serviços alterados e os caminhos anteriores dos artefatos. Preserve os comprovantes, os uploads e os dados novos. Não restaure o banco inteiro para desfazer uma alteração de código.

O ensaio não comprova disponibilidade de um provedor pago nem autoriza um teste real de publicação, exclusão ou resposta. O [registro da entrega dos canais](ACTIVITY-20261226-channels.md) continua como referência para a origem da migração.
