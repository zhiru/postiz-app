# Modelos de trabalho

Copie apenas os campos úteis para a tarefa. Os valores entre colchetes são campos a preencher. Use exemplos fictícios em material público. Consulte o [fluxo do projeto](../development/WORKFLOW-felipe-mali.md).

## Pedido e aceite

- **Resultado** — [ação observável por Felipe ou pelo usuário do produto]
- **Escopo** — [marca fictícia, área, versão, ambiente e permissões recebidas]
- **Exclusões** — [o que deve ficar sem mudanças]
- **Reprodução** — [estado inicial, passos e resultado observado]
- **Aceite** — [caso normal, negação esperada e efeito que não pode ocorrer]

## Proposta de decisão

- **Problema e restrições** — [necessidade e limites de operação]
- **Alternativas** — [compare custo, risco, reversibilidade e cobertura pelos mesmos critérios]
- **Recomendação da Mali** — [razão, teste e retorno]
- **Decisão de Felipe** — [pendente ou decisão expressa, data e alcance]
- **Contrato afetado** — [guia e teste que devem mudar depois da decisão]

## Plano ou PR

Use o [modelo da PR](../../.github/PULL_REQUEST_TEMPLATE.md) quando a abertura estiver autorizada. Indique referência de origem, alvo e exclusões.

| Critério de aceite | Revisão e ambiente | Prova e resultado | Limite ou pendência |
| --- | --- | --- | --- |
| [comportamento] | [SHA ou árvore] | [comando ou observação] | [lacuna] |

## Parecer

- **Revisão** — [base, revisão analisada, escopo e independência]
- **Achado** — [prioridade, arquivo e linha, requisito, impacto, reprodução e prova]
- **Correção e reteste** — [resultado esperado e resultado observado]
- **Parecer técnico** — [apto, corrigir ou prova pendente]
- **Decisão de integração** — [pendente ou autorização aplicável de Felipe]

## Incidente e continuidade

- **Quando e onde** — [hora UTC, revisão, ambiente e área afetada]
- **Fatos e hipótese** — [evidências observadas e o que ainda precisa ser testado]
- **Contenção autorizada** — [limite, estado anterior e efeito]
- **Entrega incerta** — [identificador privado do caso, situação dos recibos e risco de repetição]
- **Retomada** — [último passo confirmado, próximo teste seguro e condição para interromper]

## Registro de entrega

Informe o que mudou, os critérios verificados, a revisão, os testes que rodaram, as limitações, o destino do código, a versão observada no serviço e o que permaneceu sem mudança. Vincule o registro ao [catálogo](../catalog/records.md).
