# Preparação da transição em seis frentes

Registro de 27 de dezembro de 2026 em UTC, na frente `codex/postqueen-3.6.204-mali`, a partir de `1bf9c677b8caeb8eee22464d3728b324b860077b`. Felipe pediu uma migração sem publicação, com fluxos pausados e continuidade da instalação anterior.

## O que foi preparado

O [roteiro de transição](../operations/RUNBOOK-transition.md) cobre a substituição gradual das concessões, a autorização individual do agente, as reconexões e a ponte, a manutenção manual, as prévias autenticadas e a transferência incremental com recuperação. As opções de transição são explícitas. O plano de dados não substitui o acervo próprio do destino nem recupera mídias externas expiradas. Os registros de contas e a lista de lacunas ficam em local privado.

## Evidências

- Compilação do backend e do frontend e conferência de tipos na cópia isolada. A suíte TypeScript passou com 4.647 testes. Um teste de vídeo atingiu o limite de recursos na primeira execução. Repetimos com quatro CPUs visíveis para os processos de teste, inclusive a suíte completa, sem alterar os testes.
- Ensaios do conector por HTTP com banco sintético, catálogo de 43 ferramentas, PKCE, revogação, isolamento e recusa de chave genérica. Testes operacionais do gateway, código de uso único, perfis, retorno OAuth simulado, proposta cifrada e acesso à prévia.
- Validação da composição opcional e dos candidatos de rota. Ensaio isolado da ponte com transporte falso, teste de assinatura, escopo, repetição e persistência de recibos.
- Ensaio de dados com PostgreSQL descartável. Conferimos perda de autorização, recusa de conflito, rascunho preservado, colaborador ausente, índice de links, segunda execução, pausas e exclusividade da manutenção. Uma cópia completa foi restaurada em outro banco descartável. A comparação incluiu esquema, dados, permissões do aplicativo e relacionamentos.

## Revisão das proteções

A revisão independente apontou casos de identificação por nome, mudança de local do Google, autorização de manutenção vazia, dados de recuperação pouco discriminantes e parâmetros em links de comentários. Foram acrescentadas verificações de identidade e de local, recusa de arquivos inválidos, distinção entre titular e concessão, comparação de conteúdo e limpeza dos parâmetros antes da captura. O ensaio também recusa uma métrica que aponte para outro post e cobre a interrupção de um novo consentimento após a revogação.

## Limites do resultado

Essas evidências cobrem o preparo técnico. O [plano de migração](../plans/PLAN-migration.md) registra o que requer consentimento ou operação autorizada. Esta atividade não registra troca de credenciais reais, implantação, envio, renovação, ativação de fluxo nem desligamento. Não houve teste com provedor pago ou aparelho físico. O ensaio de cópia não prova que o backup real seja restaurável.
