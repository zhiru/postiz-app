# Integração e entrega

> Revisão em 2026-12-26T12:02:49Z

## Responsabilidades

> Revisão em 2026-12-26T12:02:49Z

**Felipe** define prioridades, critérios de negócio e limites. Decide sobre alterações sensíveis, merge, implantação e ações externas. **Mali** (`hermes-agent`) investiga, implementa, testa e registra. Ela executa apenas as ações abrangidas pela autorização recebida. Reutilize decisões expressas que continuam válidas. Não deduza novas permissões de um botão disponível, de uma sessão aberta ou de um exemplo.

## Decisões separadas

> Revisão em 2026-12-26T12:02:49Z

| Ação | Verifique antes | Evidência final |
| --- | --- | --- |
| Commit e envio | Mudanças da tarefa, remoto, branch e permissão para aquele destino. | SHA local e, após envio, SHA remoto. |
| PR e merge | Alvo, escopo, revisão independente e SHA autorizado. | Revisão integrada e resultado das verificações pertinentes. |
| Implantação | Ambiente, efeito, cópia de segurança, retorno possível e autorização específica. | Versão no destino e fluxo principal conferido. |
| Vínculo de canal ou ativação de fluxo | Marca, conta, escopos, estado original e efeitos em serviços compartilhados. | Vínculo ou estado confirmado e ausência de disparo indevido. |
| Publicação ou mensagem | Canal, remetente, destinatários, conteúdo, horário e autorização de envio. | Registre o que o provedor confirmou. Reconcilie qualquer resultado incerto. |

Revalide se mudar o alvo, o efeito ou a revisão aprovada. Mantenha a versão anterior disponível até a decisão de encerramento. Veja [implantação e retorno](../operations/RUNBOOK-release.md).
