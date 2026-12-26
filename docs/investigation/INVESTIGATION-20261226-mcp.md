# Investigação do conector do ChatGPT em 26 de dezembro de 2026

**Sintoma.** A consulta do catálogo pelo ChatGPT falhou com `method-header-missing` ao chamar `integrationList`. A descoberta OAuth, a autorização e a verificação interna com o protocolo anterior tinham funcionado. A rota anterior foi restaurada durante o diagnóstico e a leitura voltou a responder.

## Reprodução

1. Prepare o [ambiente de teste descartável](../policies/test-database-safety.md) e compile o backend conforme o [guia de engenharia](../usage/engineering.md).
2. Passe pelo gateway e use o [ensaio MCP](../../ops/mali-pilot/verify-mcp.cjs). Mantenha o caso com `initialize` e o caso com metadados por requisição da revisão `2026-07-28`.
3. Compare o método do corpo e o nome da ferramenta com `Mcp-Method` e `Mcp-Name`. Preserve a versão declarada pelo cliente. O ensaio usa dados fictícios e verifica um cenário em que apenas uma marca está acessível.

## Causa e tratamento

O [intermediário HTTP](../../ops/mali-pilot/studio-mcp.cjs) preservava o método apenas para `subscriptions/listen`. A chamada normal perdia os cabeçalhos que o servidor compara com o corpo. A revisão [3d4e983](https://github.com/zhiru/postiz-app/commit/3d4e983192be343b3201a34fb3b70c674e24db07) preserva os valores recebidos de `MCP-Protocol-Version`, `Mcp-Method` e `Mcp-Name` nas requisições RPC. O servidor continua responsável por verificar as divergências.

| Ensaio | Comportamento observado após a correção |
| --- | --- |
| Cliente com negociação inicial | Listagem e consulta disponíveis. |
| Metadados por requisição, método e ferramenta coerentes | HTTP 200 e leitura da integração da marca esperada. |
| Método ou nome divergente do corpo | HTTP 400 em ambos os casos. |
| Conector instalado, após a troca pública | Os identificadores retornados corresponderam ao destino. A filtragem por marca foi validada no calendário. |

## Para a próxima troca

Teste o cliente conectado antes de concluir. Uma lista com os mesmos nomes de marcas pode vir do sistema anterior. Compare, em ambiente privado, os identificadores retornados com os do destino e repita a consulta com uma marca sem resultados. Registre somente o resultado agregado. Consulte o [guia do conector](../integrations/INTEGRATION-chatgpt.md) e o [procedimento de reversão](../operations/RUNBOOK-release.md).
