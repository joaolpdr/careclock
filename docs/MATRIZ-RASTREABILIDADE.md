# CareClock — Matriz de rastreabilidade (histórias × telas)

**Data:** 09/12/2026 (revisão 2, depois de aplicar a auditoria) · **Base:** PRD aprovado `.claude/prds/careclock.prd.md`
(43 histórias, US-01 a US-43) × mockup `.claude/previews/careclock-telas.html` (**44 telas**)
**Escopo:** liga cada história de usuário às telas que a atendem. As telas ainda não existem no código
(`src/app/` só tem as rotas do template), então a matriz é feita sobre o mockup.
Os achados da `AUDITORIA-JORNADA.md` são citados pelo código (ex.: A3, E1).

**Legenda de cobertura**
- ✅ **Total**: a tela atende a história e os critérios de aceite do PRD.
- 🟡 **Parcial**: a tela existe, mas falta parte dos critérios de aceite.
- ❌ **Nenhuma**: nenhuma tela atende.
- ➖ **Não se aplica**: comportamento em segundo plano, sem tela própria.

> **Navegação no mockup:** botões, alertas e cartões com destino definido levam (rolando a página) até a tela de destino,
> que pisca em verde. Isso documenta os fluxos sem precisar de setas.

---

## 1. Inventário das telas

Total conferido: **44 telas** — as 19 originais (1 a 18 e 9b) + 25 novas (19 a 43).
Telas originais que **mudaram de papel** estão marcadas com ⟳.

| Tela | Nome | Grupo no mockup | `id` no mockup |
|---|---|---|---|
| T1 | Hoje (com dose atrasada e "por [nome]") | Telas principais | `screen-today` |
| T2 | Remédios (com filtro "Todos") | Telas principais | `screen-meds` |
| T3 ⟳ | **Editar remédio** (antes: cadastro passo 2) | Telas principais | `screen-form` |
| T4 | Detalhe do remédio | Telas principais | `screen-detail` |
| T5 | Família (com engrenagem de Ajustes) | Telas principais | `screen-family` |
| T6 | Modo viagem (resultado, com ações nos itens) | Telas principais | `screen-travel` |
| T7 ⟳ | Boas-vindas **e consentimento** | Primeiro acesso | `screen-welcome` |
| T19 | Hoje vazio (1º uso) | Primeiro acesso | `screen-today-empty` |
| T20 | Remédios vazio | Primeiro acesso | `screen-meds-empty` |
| T9 | Cadastro · passo 1 de 3 — Qual remédio | Cadastro (3 passos) | `screen-form-step1` |
| T9b | Escanear a caixa | Cadastro (3 passos) | `screen-scan` |
| T21 | Câmera sem permissão | Cadastro (3 passos) | `screen-camera-denied` |
| T22 | Código não encontrado | Cadastro (3 passos) | `screen-scan-notfound` |
| T23 | Cadastro manual (fora da lista) | Cadastro (3 passos) | `screen-manual` |
| T10 ⟳ | Cadastro · passo 2 de 3 — Quanto e quando (dose, horários, duração) | Cadastro (3 passos) | `screen-form-step3` |
| T11 ⟳ | Cadastro · passo 3 de 3 — Receita e estoque (opcionais) + resumo | Cadastro (3 passos) | `screen-form-step4` |
| T24 | Aviso de princípio ativo repetido | Cadastro (3 passos) | `screen-duplicate` |
| T8 ⟳ | **Remédio salvo + permitir notificações** (no contexto) | Cadastro (3 passos) | `screen-notif-permission` |
| T25 | Lembretes desligados (notificação negada) | Cadastro (3 passos) | `screen-notif-denied` |
| T12 | Adicionar dependente | Família | `screen-add-dependent` |
| T26 | Dependente adicionado → 1º remédio | Família | `screen-dependent-added` |
| T27 | Editar dependente | Família | `screen-edit-dependent` |
| T28 | Confirmar remoção do dependente | Família | `screen-remove-dependent` |
| T13 | Central de alertas (com receita vencida e cadastro incompleto) | Avisos | `screen-alerts` |
| T14 | Lembrete (tela bloqueada) | Avisos | `screen-lock-notif` |
| T29 | Ações da dose | Registro de doses | `screen-dose-sheet` |
| T30 | Pular dose — motivo | Registro de doses | `screen-dose-skip` |
| T31 | Dose já registrada por outro cuidador | Registro de doses | `screen-dose-already` |
| T32 | Histórico de doses | Registro de doses | `screen-history` |
| T33 | Encerrar ou excluir remédio | Remédio existente | `screen-end-med` |
| T34 | Tratamentos encerrados | Remédio existente | `screen-ended` |
| T15 | Comprei mais (caixas ou avulsos) | Ações rápidas | `screen-sheet-stock` |
| T16 | Nova receita | Ações rápidas | `screen-sheet-rx` |
| T35 | Viagens (lista) | Viagem e ajustes | `screen-trips` |
| T36 | Viagens vazio | Viagem e ajustes | `screen-trips-empty` |
| T17 | Nova viagem | Viagem e ajustes | `screen-new-trip` |
| T18 | Ajustes (com Conta, tolerância de atraso e consentimento) | Viagem e ajustes | `screen-settings` |
| T37 | Apagar todos os dados | Viagem e ajustes | `screen-delete-all` |
| T38 | Entrar ou criar conta | Conta e cuidado compartilhado | `screen-account` |
| T39 | Quem cuida da Maria (cuidadores do paciente) | Conta e cuidado compartilhado | `screen-caregivers` |
| T40 | Remover acesso de cuidador | Conta e cuidado compartilhado | `screen-remove-caregiver` |
| T41 | Convidar cuidador (código e link) | Conta e cuidado compartilhado | `screen-invite` |
| T42 | Aceitar convite (celular do convidado) | Conta e cuidado compartilhado | `screen-accept-invite` |
| T43 | Sem internet e conflitos | Conta e cuidado compartilhado | `screen-sync` |

> Os `id` de T10 e T11 (`screen-form-step3`, `screen-form-step4`) ficaram com os nomes antigos para não quebrar referências.
> O cadastro agora tem **3 passos**: T9 → T10 → T11.

---

## 2. Matriz história × tela

### E1 — Primeiro acesso e perfis
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-01 | M | Começar só com o nome | T7 → T19 | ✅ Total | Onboarding em 2 telas: nome + consentimento (T7) e Hoje vazia com "Escanear a caixa"/"Buscar pelo nome" (T19). Permissão saiu do meio do fluxo (A2, A3). |
| US-02 | M | Cadastrar dependentes | T12, T5, T26 | ✅ Total | Após adicionar, T26 oferece "Adicionar o 1º remédio da Ana" (E2). |
| US-03 | M | Editar/remover dependente | T5 → T27 → T28 | ✅ Total | Cartões da Família levam à edição (E1). A remoção avisa que remédios e histórico serão apagados e não dá para desfazer. |
| US-04 | M | Filtro "Todos" / pessoa | T1, T2, T20 | ✅ Total | "Todos" agora também na T2. |

### E2 — Cadastro de remédio
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-05 | M | Buscar por nome comercial ou princípio ativo | T9 | ✅ Total | — |
| US-06 | M | Escanear código de barras | T9b, T21, T22 | ✅ Total | Câmera negada (G1) e código não encontrado com "Digitar o nome" (G3). |
| US-07 | M | Digitar remédio fora da lista | T9 → T23 | ✅ Total | Nome, concentração (opcional) e forma (G2). |
| US-08 | M | Uso contínuo × temporário | T10, T3, T2, T13 | ✅ Total | A escolha foi para o passo 2 ("Por quanto tempo?"). |
| US-09 | M | Tipo de receita | T11, T3 | ✅ Total | Vem pré-selecionado "do catálogo" e pode ser trocado (A5). No cadastro manual, o usuário escolhe. |
| US-10 | M | Dose (frações) e horários | T10, T3 | ✅ Total | Horários só no passo 2 (A1 resolvido). Padrão: horário fixo; 1ª dose = hoje no próximo horário. |
| US-11 | M | Deixar receita e estoque para depois | T11, T13, T2 | ✅ Total | "Adicionar depois" em receita e estoque (A4); lembrete "Cadastro incompleto" na T13 e selo "Falta a receita" na T2. |
| US-12 | M | Aviso de princípio ativo duplicado | T24 | ✅ Total | Ao salvar, com "Ver o remédio que já existe" e "É isso mesmo, salvar". |
| US-13 | M | Editar, encerrar ou excluir remédio | T4 → T3 → T33, T34 | ✅ Total | Encerrar preserva o histórico (vai para T34); excluir informa quantos registros serão apagados (H1, H2). |

### E3 — Lembretes e registro de doses
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-14 | M | Doses do dia em ordem de horário | T1 | ✅ Total | — |
| US-15 | M | Notificação na hora, inclusive de madrugada | T14, T8, T25 | ✅ Total | Permissão pedida no contexto (T8); T25 trata a recusa. App fechado/reinício: RNF-02. |
| US-16 | M | Marcar "tomei" pela notificação | T14 | ✅ Total | — |
| US-17 | M | Outro horário, adiar ou pular no app | T1 → T29 → T30 | ✅ Total | Tocar na dose (ou ⋯) abre: tomei agora / tomei às __ / adiar / pular; pular pede motivo opcional (B1, B3). |
| US-18 | M | Ver doses atrasadas | T1, T13, T18 | ✅ Total | Estado "Atrasada há 1h41" na T1 (B2); tolerância "Considerar a dose atrasada após 30 min" na T18. |
| US-19 | M | Histórico de doses por remédio | T4 → T32 | ✅ Total | Data, horário previsto e real, status e quem registrou. |
| US-20 | M | Estoque descontado ao marcar "tomei" | T1, T4, T2 | ✅ Total (indireta) | Regra de negócio. |

### E4 — Receita
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-21 | M | Registrar a receita | T16, T11 | ✅ Total | — |
| US-22 | M | Aviso antes de a receita vencer | T1, T13, T4, T18 | ✅ Total | Destaque de **receita vencida** na T13 (Sinvastatina). |
| US-23 | M | Nova receita a partir do alerta | T1/T13/T4 → T16 | ✅ Total | Alerta da T1 abre direto a T16 (C1). |

### E5 — Estoque
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-24 | M | Até quando o remédio dura | T4, T2, T11 | ✅ Total | — |
| US-25 | M | Aviso de estoque acabando | T1, T13, T11, T3, T18 | ✅ Total | — |
| US-26 | M | Registrar compra (caixas ou unidades) | T15 | ✅ Total | Seletor "Caixas de 30 / Comprimidos avulsos"; prévia mostra a soma. |

### E6 — Viagem
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-27 | M | Datas da viagem e quem vai | T17, T6 | ✅ Total | — |
| US-28 | M | O que falta comprar antes de viajar | T6 → T15 | ✅ Total | "Comprei mais" no item (F2). |
| US-29 | M | Receita que vence antes/durante a viagem | T6 → T16 | ✅ Total | Casos "antes" (Clonazepam) e "durante" (Losartana), com "Nova receita" (F2) e dica de bagagem de mão (F3). |
| US-30 | M | Checklist da mala e compartilhar | T6 | ✅ Total | — |
| US-31 | M | Viagens futuras e passadas | T35, T36 | ✅ Total | A aba abre na lista; vazio com "Nova viagem" (F1). |

### E7 — Cuidado compartilhado
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-32 | M | Convidar outro cuidador | T39 → T41, T42 | ✅ Total | Código + link (48 h, uso único); o convidado vê só os pacientes escolhidos. |
| US-33 | M | Ver em tempo real quem deu a dose | T1, T32 | ✅ Total | "✓ por Carla às 08:05" na dose e "por [nome]" no histórico. |
| US-34 | M | Impedir dose duplicada | T31 | ✅ Total | "Carla já deu esta dose · 22:03 · Não dê de novo." |
| US-35 | M | Registrar doses offline | T43 | ✅ Total | Indicador "Sem internet · 2 registros aguardando" e escolha do registro em conflito. |
| US-36 | M | Cancelar lembrete de dose já dada | — | ➖ Não se aplica | Segundo plano; validar no Milestone 7. |
| US-37 | M | Remover acesso de outro cuidador | T39 → T40 | ✅ Total | Remoção imediata; o histórico mantém o autor. |
| US-38 | D | Aviso de dose atrasada a todos | — | ❌ Nenhuma | Prioridade "depois" — não desenhado de propósito. |

### E8 — Conta, privacidade e ajustes
| ID | Prio | História (resumo) | Tela(s) | Cobertura | Nota |
|---|---|---|---|---|---|
| US-39 | M | Criar conta | T18 → T38 | ✅ Total | Apple, Google ou código por e-mail; deixa claro que sem conta o app funciona. |
| US-40 | M | Consentir com o uso de dados de saúde | T7, T18, T42 | ✅ Total | Caixa de consentimento **explícito e específico** (dados de saúde, finalidade); "Começar" só habilita marcada. Retirar em T18. O convidado também consente (T42). |
| US-41 | M | Exportar e apagar todos os dados | T18, T37 | ✅ Total | Exportação PDF/CSV; exclusão lista o que será apagado e exige digitar APAGAR. |
| US-42 | M | Ajustar antecedências e texto grande | T18 | ✅ Total | — |
| US-43 | D | Modo escuro | T18 | ✅ Total | "Tema Automático". Telas escuras ficam para os tokens na implementação. |

---

## 3. Matriz inversa (tela → histórias)

| Tela | Histórias |
|---|---|
| T1 Hoje | US-04, 14, 17, 18, 20, 22, 23, 25, 33 |
| T2 Remédios | US-04, 08, 11, 13, 20, 24 |
| T3 Editar remédio | US-08, 09, 10, 13, 25 |
| T4 Detalhe | US-13, 19, 20, 22, 23, 24, 26 |
| T5 Família | US-02, 03 |
| T6 Viagem (resultado) | US-27, 28, 29, 30 |
| T7 Boas-vindas e consentimento | US-01, 40 |
| T8 Remédio salvo + permissão | US-15 |
| T9 / T9b Passo 1 / Escanear | US-05, 06, 07, 09 |
| T10 Passo 2 | US-08, 10 |
| T11 Passo 3 | US-09, 11, 21, 24, 25 |
| T12 Adicionar dependente | US-02 |
| T13 Central de alertas | US-08, 11, 18, 22, 23, 25 |
| T14 Lembrete | US-15, 16 |
| T15 Comprei mais | US-26, 28 |
| T16 Nova receita | US-21, 23, 29 |
| T17 Nova viagem | US-27 |
| T18 Ajustes | US-18, 22, 25, 39, 40, 41, 42, 43 |
| T19 Hoje vazio | US-01 |
| T20 Remédios vazio | US-04 |
| T21 / T22 Câmera negada / código não encontrado | US-06, 07 |
| T23 Cadastro manual | US-07 |
| T24 Princípio ativo repetido | US-12 |
| T25 Lembretes desligados | US-15 |
| T26 Dependente adicionado | US-02 |
| T27 / T28 Editar / remover dependente | US-03 |
| T29 / T30 Ações da dose / pular | US-17 |
| T31 Dose já registrada | US-34 |
| T32 Histórico | US-19, 33 |
| T33 / T34 Encerrar-excluir / encerrados | US-13 |
| T35 / T36 Viagens / vazio | US-31 |
| T37 Apagar dados | US-41 |
| T38 Conta | US-39 |
| T39 / T40 Cuidadores / remover acesso | US-32, 37 |
| T41 / T42 Convidar / aceitar | US-32, 40 |
| T43 Sincronização | US-35 |

---

## 4. Lacunas

### 4.1 Telas que não atendem nenhuma história
**Nenhuma.**

### 4.2 Histórias sem nenhuma tela
Só a **US-38** (prioridade "depois"), deixada de fora de propósito. US-36 não precisa de tela (➖).

### 4.3 Histórias com cobertura parcial
**Nenhuma.**

### 4.4 Pontos para decidir na implementação (não bloqueiam a Fase 3)
- **Modo escuro:** só a opção existe (T18); as telas escuras saem dos tokens de tema.
- **"Ler o nome" pela câmera (T9b):** o seletor continua no mockup, mas a priorização ICE deixou o recurso para a v1.1.
  Esconder o seletor no MVP ou manter como "em breve".
- **Confirmação final de "Excluir remédio" (T33):** descrita na nota da tela, não desenhada (reusa o diálogo da T28).
- **Validades sugeridas por tipo de receita** continuam dependendo de validação com farmacêutico (ver `PLAN.md`).

---

## 5. Resumo

| Cobertura | Todas (43) | Só MVP (41) |
|---|---|---|
| ✅ Total | 41 | 40 |
| 🟡 Parcial | 0 | 0 |
| ❌ Nenhuma | 1 (US-38, D) | 0 |
| ➖ Não se aplica | 1 | 1 |

- **100% das histórias do MVP com tela** (40 de 41 cobertas; a outra é segundo plano). Antes: 39% (16 de 41).
- **Cenário único do Clonazepam/Maria** em todas as telas: receita emitida em 10/11/2026, válida por 30 dias, vence em 10/12;
  ½ comprimido às 22:00; 14 comprimidos, dura até 04/01; nova receita de 07/12 vence em 06/01/2027. "Hoje" = segunda, 07/12/2026.
- **Textos conflitantes com o PRD corrigidos:** T5 não diz mais "dados ficam no seu celular" e T18 troca
  "Backup na nuvem · Em breve" por Conta e Sincronização.
- **Acessibilidade:** textos de interface com mínimo de 14 px (abas, selos, dicas, rótulos).
