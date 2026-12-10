# CareClock — Auditoria de jornada e priorização

**Data:** 07/12/2026 · **Base:** mockup `.claude/previews/careclock-telas.html` (19 telas)
**Método:** `product-lens` — Modo 3 (User Journey Audit) + Modo 4 (priorização ICE).
Auditoria feita sobre o mockup (não há app rodando ainda): cada jornada foi percorrida tela a tela,
contando interações e procurando becos sem saída, entradas inexistentes e inconsistências.

---

## 1. Time-to-value

**Primeira vitória do usuário:** receber o 1º lembrete de um remédio cadastrado por ele.

| Etapa | Tela | Interações (hoje) |
|---|---|---|
| Boas-vindas + nome | 7 | 2 |
| Permitir notificações | 8 | 1 |
| Hoje (vazio) → adicionar | — *não desenhada* | 1 |
| Passo 1: buscar/escanear + escolher | 9 / 9b | 3 |
| Passo 2: tipo, receita (tipo + data + validade), **horários** | 3 | 5–6 |
| Passo 3: dose, frequência, intervalo, 1ª dose, início | 10 | 4–5 |
| Passo 4: estoque, embalagem, aviso → salvar | 11 | 3 |
| **Total** | | **~20 interações · ~2–3 min** |

**Meta sugerida:** ≤ 10 interações / ~60 s até o remédio salvo.
É alcançável com catálogo + padrões inteligentes + campos opcionais (ver correção #1).

---

## 2. Jornadas auditadas

### A. Primeiro uso → primeiro remédio  ⚠️ fricção alta
| # | Achado | Gravidade |
|---|---|---|
| A1 | **Horários aparecem duas vezes**: no passo 2 (tela 3) e no passo 3 (tela 10). | 🔴 Inconsistência |
| A2 | **Permissão de notificação pedida antes de qualquer valor** (tela 8, logo após o nome). O usuário ainda não tem remédio, então o "por quê" é abstrato → mais recusas. Padrão de mercado: pedir no contexto, logo após salvar o 1º remédio ("Quer ser avisado às 22:00?"). | 🔴 |
| A3 | **Hoje vazio não existe.** Depois das boas-vindas o usuário cai numa tela não desenhada. | 🔴 |
| A4 | **Receita e estoque parecem obrigatórios.** Quem cadastra com a caixa na mão nem sempre tem a receita por perto. Precisam de "Adicionar depois". | 🟡 |
| A5 | **Tipo de receita é perguntado mesmo quando o catálogo já sabe** (tarja preta → controle especial). Deveria vir pré-selecionado, com opção de trocar. | 🟡 |
| A6 | "Para quem?" no passo 1 não herda o perfil selecionado na aba Remédios. | 🟢 |

### B. Dia a dia (tomar a dose)  ⚠️ caso mais comum incompleto
| # | Achado | Gravidade |
|---|---|---|
| B1 | **Na tela Hoje só existe "Tomei".** Faltam: *tomei em outro horário*, *adiar*, *pular*. Esquecer e tomar depois é o cenário mais frequente. | 🔴 |
| B2 | **Não existe estado "atrasada"** para doses que passaram do horário sem registro. O estilo até existe no CSS, mas não é usado em nenhuma tela. | 🔴 |
| B3 | A notificação (tela 14) tem as 3 ações, mas o app não. As duas precisam ter as mesmas ações. | 🟡 |

### C. Renovar receita  ✅ bom
Alerta (Hoje/Central) → Detalhe → **Nova receita** (sheet) = **3 toques**. Fluxo claro.
| # | Achado | Gravidade |
|---|---|---|
| C1 | Para destino do toque no alerta da tela Hoje: definir (sugestão: abre direto o sheet "Nova receita"). | 🟢 |

### D. Estoque acabando  ✅ bom
Central → **Comprei mais** → salvar = **3 toques**. Prévia "dura até" é um ótimo reforço.

### E. Dependentes  ⚠️ becos sem saída
| # | Achado | Gravidade |
|---|---|---|
| E1 | **Não é possível editar nem remover dependente.** O cartão não leva a lugar nenhum. | 🔴 |
| E2 | Após "Adicionar" dependente, não há próximo passo. Sugestão: "Adicionar o 1º remédio da Ana?". | 🟡 |
| E3 | **Ajustes não tem entrada.** A tela 18 volta para "Família", mas Família não tem ícone de engrenagem. | 🔴 |

### F. Viagem  ⚠️ entrada e saída incompletas
| # | Achado | Gravidade |
|---|---|---|
| F1 | **A aba Viagem abre direto num resultado.** Faltam estado vazio, lista de viagens e o botão "Nova viagem". | 🔴 |
| F2 | Itens com problema não têm ação: "Faltam 24" deveria oferecer **Comprei mais**, e "Receita vence antes da viagem", **Nova receita**. | 🟡 |
| F3 | Para controle especial: sugerir "Leve a receita (ou cópia) na bagagem de mão". | 🟢 |

### G. Escanear a caixa  ✅ bom, faltam bordas
| # | Achado | Gravidade |
|---|---|---|
| G1 | **Câmera negada** (permissão) não desenhada. | 🟡 |
| G2 | **"Digitar o nome"** (cadastro manual) não leva a lugar nenhum. | 🔴 |
| G3 | Código não encontrado no catálogo: definir a mensagem e o caminho. | 🟡 |

### H. Remédio existente  ⚠️
| # | Achado | Gravidade |
|---|---|---|
| H1 | **Editar / encerrar tratamento / excluir** não desenhados ("Editar remédio" é só um botão). | 🔴 |
| H2 | Tratamentos encerrados: o link existe, mas a tela não. | 🟢 |

### Consistência dos dados do mockup (vira especificação, então importa)
- **Clonazepam/Maria** está diferente entre as telas:
  - Telas 3 e 11: receita emitida em 02/12, vence 01/01.
  - Telas 4, 13 e 1: emitida em 10/11, vence 10/12.
  - Tela 10 mostra 8/8h (06/14/22h); as demais mostram ½ comprimido só às 22:00.
- Isso precisa ser alinhado para os testes de UI usarem um único cenário.

### Acessibilidade (rápido — auditoria completa com `ecc:accessibility`)
- Textos de 12–13 px (rótulos das abas, badges, hints) são pequenos para idosos. Sugestão: mínimo de 14 px, e o modo "Texto grande" escala tudo.
- A cor do perfil (borda da dose) sempre aparece acompanhada do nome ✅ (não depende só de cor).
- Botões ≥ 44 px ✅.

---

## 3. Top 3 correções de onboarding

1. **Cadastro enxuto (3 passos):** catálogo pré-preenche forma, embalagem e tipo de receita; remover horários do passo 2; receita e estoque com "Adicionar depois"; padrões inteligentes (1ª dose = próximo horário cheio). → de ~20 para ~10 interações.
2. **Permissão no contexto + Hoje vazio:** Boas-vindas → Hoje vazio com CTA grande "Adicionar 1º remédio" (busca ou câmera) → depois de salvar: "Quer ser avisado às 22:00?" → permissão.
3. **Ações completas da dose:** sheet ao tocar numa dose (tomei agora / tomei às __ / adiar / pular) + estado "atrasada" na tela Hoje.

---

## 4. Priorização ICE (o que desenhar agora)

Pontuação = Impacto × Confiança ÷ Esforço (1–5 cada).

| Rank | Item | I | C | E | ICE | Decisão |
|---|---|---|---|---|---|---|
| 1 | Estados vazios (Hoje, Remédios, Viagem) | 4 | 5 | 1 | **20,0** | ✅ Desenhar agora |
| 2 | Permissão no contexto (após 1º remédio) | 4 | 4 | 1 | **16,0** | ✅ Agora |
| 3 | Cadastro manual ("Digitar o nome") | 3 | 5 | 1 | **15,0** | ✅ Agora |
| 3 | Editar / remover dependente | 3 | 5 | 1 | **15,0** | ✅ Agora |
| 3 | Entrada para Ajustes (engrenagem) | 3 | 5 | 1 | **15,0** | ✅ Agora |
| 6 | Ações da dose + estado atrasado | 5 | 5 | 2 | **12,5** | ✅ Agora |
| 7 | Ações nos itens da viagem | 3 | 4 | 1 | **12,0** | ✅ Agora |
| 7 | Permissão negada (notificação/câmera) | 3 | 4 | 1 | **12,0** | ✅ Agora |
| 7 | CTA "1º remédio" após adicionar dependente | 3 | 4 | 1 | **12,0** | ✅ Agora |
| 10 | Cadastro enxuto (corrigir passos 2–4) | 5 | 4 | 2 | **10,0** | ✅ Agora |
| 10 | Editar / encerrar / excluir remédio | 4 | 5 | 2 | **10,0** | ✅ Agora |
| 12 | Lista de viagens + Nova viagem | 3 | 4 | 2 | **6,0** | ✅ Agora (é o que liga o fluxo) |
| 13 | Histórico completo de doses | 2 | 3 | 2 | 3,0 | ⏭️ Na implementação |
| 14 | Modo escuro | 2 | 3 | 3 | 2,0 | ⏭️ Na implementação (tokens) |
| 15 | Ler o nome pela câmera (texto) | 2 | 3 | 4 | 1,5 | ⏭️ v1.1 |

---

## 5. Recomendação

**Ainda não seguir para a Fase 3.** As telas principais estão sólidas (renovação de receita, estoque e escaneamento
têm ótimo fluxo), mas há **8 itens 🔴** que deixam o usuário sem saída, e dois deles estão no primeiro uso.

**Próximo passo:** desenhar no canvas os itens ✅ do ranking (12 itens, quase todos de esforço 1, porque reutilizam
componentes existentes) e alinhar os dados do cenário Clonazepam. Depois, **Save and Finish** → Fase 3.

---

## 6. Status — correções aplicadas (09/12/2026)

Todas as correções acima foram aplicadas no mockup (`.claude/previews/careclock-telas.html`, agora com **44 telas**).
Mapa de telas atualizado: `MATRIZ-RASTREABILIDADE.md`.

### Time-to-value depois das correções
| Etapa | Tela | Interações |
|---|---|---|
| Nome + consentimento → Começar | T7 | 3 |
| Hoje vazio → Escanear a caixa | T19 | 1 |
| Escanear → "Usar este remédio" | T9b | 1 |
| Passo 2: dose + horário (resto vem com padrão) | T10 | 2–3 |
| Passo 3: "Adicionar depois" ou confirmar → Salvar | T11 | 1–3 |
| "Sim, me avise" | T8 | 1 |
| **Total** | | **~9–12 interações · ~60 s** (antes: ~20 · 2–3 min) |

### Achados
| # | Status | Onde |
|---|---|---|
| A1 Horários duplicados | ✅ | Horários só no passo 2 (T10); T3 virou "Editar remédio". |
| A2 Permissão antes do valor | ✅ | T8 agora aparece depois do 1º remédio salvo ("Quer ser avisado às 22:00?"). |
| A3 Hoje vazio | ✅ | T19. |
| A4 Receita/estoque obrigatórios | ✅ | "Adicionar depois" no passo 3 (T11) + lembrete na T13. |
| A5 Tipo de receita do catálogo | ✅ | Pré-selecionado com "Veio do catálogo · toque para trocar" (T11, T3). |
| A6 "Para quem?" herdado | ✅ | Dica na T9: "Já vem com a pessoa escolhida na aba Remédios". |
| B1 Ações da dose | ✅ | T29 (tomei agora / às __ / adiar / pular) e T30 (motivo). |
| B2 Estado atrasada | ✅ | T1 (Metformina 08:00, "Atrasada há 1h41") + tolerância na T18. |
| B3 App × notificação | ✅ | Mesmas ações nas duas (T29 e T14). |
| C1 Destino do alerta | ✅ | Alerta de receita da T1 abre a T16; o de estoque, a T15. |
| E1 Editar/remover dependente | ✅ | T27, T28. |
| E2 Próximo passo após dependente | ✅ | T26. |
| E3 Entrada para Ajustes | ✅ | Engrenagem na T5. |
| F1 Lista/vazio de viagens | ✅ | T35, T36; T6 volta para "Viagens". |
| F2 Ações nos itens da viagem | ✅ | "Comprei mais" e "Nova receita" na T6. |
| F3 Receita na bagagem de mão | ✅ | Dica no item controlado da T6. |
| G1 Câmera negada | ✅ | T21. |
| G2 "Digitar o nome" | ✅ | T23. |
| G3 Código não encontrado | ✅ | T22. |
| H1 Editar/encerrar/excluir | ✅ | T3, T33. |
| H2 Tratamentos encerrados | ✅ | T34. |
| Dados do Clonazepam | ✅ | Cenário único: emitida 10/11, vence 10/12, ½ comp. às 22:00 (T1, T3, T4, T6, T8, T10, T11, T13, T14, T16). Data corrigida para segunda-feira, 07/12/2026. |
| Acessibilidade (texto < 14 px) | ✅ | Mínimo de 14 px em abas, selos, dicas e rótulos. |

Itens do ICE marcados ⏭️ seguem para a implementação: **modo escuro** (tokens) e **"Ler o nome" pela câmera** (v1.1).
O histórico completo (#13) acabou desenhado (T32) porque o PRD o exige na US-19.

**Nova recomendação:** o mockup está pronto para a **Fase 3**. As lacunas da matriz foram fechadas, incluindo o cuidado
compartilhado (E7), conta (US-39) e consentimento LGPD (US-40), que não estavam na auditoria original.
