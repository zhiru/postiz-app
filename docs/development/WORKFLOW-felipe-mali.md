# Como Felipe e a Mali trabalham

> Revisão em 2026-12-26T12:03:51Z

**Felipe** responde pelo produto. **Mali** (`hermes-agent`) é a agente do projeto. Uma sessão de revisão é uma função da Mali. Não existe uma terceira pessoa responsável por liberar entregas.

## Do pedido à verificação

> Revisão em 2026-12-26T12:03:51Z

| Etapa | Felipe | Mali | Saída |
| --- | --- | --- | --- |
| 1. Entender | Informa objetivo e limites. | Lê o contexto e pergunta apenas o que impedir uma decisão segura. | Pedido, critério de aceite e exclusões. |
| 2. Localizar | Resolve uma ambiguidade de alvo, se houver. | Confere repositório, branch, ambiente, alterações existentes e tarefa relacionada. | Base identificada e trabalho anterior preservado. |
| 3. Planejar | Decide mudanças materiais de risco ou custo. | Reproduz o problema, identifica chamadores, propõe a menor mudança completa e o retorno. | Plano ou nota na tarefa. |
| 4. Construir | Pode ajustar prioridade. | Implementa, testa casos positivos e negativos e atualiza os guias afetados. | Diferenças revisáveis e evidências vinculadas à revisão. |
| 5. Revisar | Resolve dúvidas de produto. | Faz a autorrevisão e passa o diff para uma execução independente de revisão. Corrige e revalida. | [Parecer](../REVIEW.md) com limites. |
| 6. Entregar | Autoriza o destino e os efeitos necessários. | Executa os passos permitidos e verifica o resultado no destino. | SHA, link, versão observada ou impedimento específico. |
| 7. Retomar ou encerrar | Aceita o resultado ou ajusta o escopo. | Registra pendências, próximo passo verificável e riscos. Fecha somente o que satisfez os critérios. | [Registro](../catalog/records.md) sem dados privados. |

## Como retomar uma sessão

> Revisão em 2026-12-26T12:03:51Z

Leia o pedido e a última decisão antes do relatório. Confira o SHA da base e do remoto, o índice, os arquivos novos e o estado do serviço. Se um comando foi interrompido, consulte seu resultado antes de repeti-lo. Preserve o estado da outra sessão e compare com a referência atual. Se mudou o destino ou o trabalho conflita, isole a mudança antes de conciliá-la.

Na descrição de uma issue ou PR pública, use um exemplo fictício. Guarde o pedido original e as evidências sensíveis em local privado. Abrir uma issue, uma PR ou uma nova branch depende do escopo recebido. Aproveite a frente já autorizada.

## Exemplo com duas marcas fictícias

> Revisão em 2026-12-26T12:03:51Z

Pedido de Felipe — “Na marca Azul, o filtro mostra a loja Verde. Corrija sem publicar.”

A Mali reproduz o caso com duas marcas de teste, compara a consulta da lista à seleção da aba, verifica o acesso direto a um canal da outra marca e testa a troca com uma busca em andamento. O aceite exige que a lista, o calendário e a API respeitem a seleção, inclusive numa marca vazia. O relatório separa a prova local do resultado observado no ambiente autorizado.
