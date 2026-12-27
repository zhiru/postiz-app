# Implantação e retorno do Mali Posts

> Revisão em 2026-12-27T02:19:43Z

Procedimento para uma implantação autorizada. Use o inventário privado para localizar o ambiente real. Confirme o estado em execução, pois o nome de um diretório pode ser legado. Para a troca de instalação, siga também o [roteiro de transição](RUNBOOK-transition.md). O piloto isolado tem [instruções próprias](mali-compatibility-port.md).

## Preparar

> Revisão em 2026-12-26T12:06:25Z

1. Registre o pedido, a autorização aplicável, a revisão, o destino, os componentes e os serviços protegidos. Verifique a versão efetiva, os vínculos, a saúde e o trabalho em curso.
2. Confira filas, reservas de publicação e fluxos ativos. Em migração sem envio, interrompa a troca se houver risco de despachar trabalho antigo ou duplicado. Mantenha o serviço de origem e os recibos disponíveis.
3. Guarde configuração e dados recuperáveis em local privado. Confira a integridade, o método de retorno e a separação entre credenciais do piloto, produção e revisão.
4. Compile e teste no ambiente isolado. Compare a lista de arquivos, os hashes, o identificador da interface e os serviços afetados com o artefato revisado. Não inclua credenciais ou dados de clientes.

## Trocar em etapas

> Revisão em 2026-12-26T12:06:25Z

O [complemento de canais](../../ops/mali-pilot/compose.channels.yaml) pressupõe o estúdio e o leitor configurados. Não aplique o complemento diretamente sobre um ambiente de teste ou uma instalação desconhecida. Confira o [guia de opções do estúdio](../../ops/mali-pilot/README.md) e os caminhos reais de montagem.

| Etapa | Verificação de aceitação |
| --- | --- |
| Transporte | Serviço saudável, referências privadas legíveis e canais distintos para consulta e entrega. |
| Vínculos | Mesmas marcas, contas e caixa esperadas, sem ativação acidental ou exposição de token. |
| API, worker e interface | Serviços na revisão prevista, rotas protegidas, filas corretas, login e arquivos estáticos válidos. |
| Conector e eventos | Descoberta OAuth, autorização de leitura no destino correto, ausência de acesso anônimo e recusa de evento sem assinatura. |
| Encerramento | Recontar filas e fluxos, comparar estados, verificar a disponibilidade do serviço anterior e registrar as limitações. |

A leitura pública da tela de entrada é uma prova parcial. Use uma consulta autenticada de baixo impacto para testar o caminho principal. Deixe envios, renovações compartilhadas e novos escopos para ações autorizadas.

## Se a troca falhar

> Revisão em 2026-12-26T12:06:25Z

Pare a mudança dependente. Registre qual etapa entrou, a falha e os pedidos em curso. Com autorização aplicável, restaure o roteamento e os artefatos anteriores apenas nos serviços afetados. Reconcilie os registros alterados sob condição de versão. Nunca substitua o banco inteiro por cima de trabalho novo para corrigir uma rota.

Revalide a origem, o destino, os vínculos e as filas. Preserve recibos, chaves de repetição e eventos pendentes. Se o destino já aceitou uma operação externa, reverter o código não desfaz essa ação. Siga o [diagnóstico](RUNBOOK-diagnostics.md).
