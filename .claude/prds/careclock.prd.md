# CareClock

## Problem
Cuidadores familiares, como um filho(a) que cuida dos pais idosos ou pais com uma criança em tratamento, administram remédios
de várias pessoas, em vários horários (inclusive de madrugada), e muitas vezes se revezam com outro cuidador.
Hoje isso é controlado com quadros, papel, alarmes e memória: doses são esquecidas ou dadas em dobro, a receita
vence sem aviso (crítico em remédios de controle especial) e o remédio acaba sem que ninguém perceba. O custo de não
resolver é risco à saúde do paciente e sobrecarga de quem cuida.

## Evidence
- **Observação direta:** uma cuidadora acompanhava um paciente pós-AVC (hemiplegia à direita) com esquizofrenia, com
  remédios em **4 períodos: manhã, tarde, noite e madrugada**. **Dois cuidadores se revezavam.** Para não errar,
  compraram um **quadro** onde cada um marcava a dose que deu. Isso mostra uma dor real: a solução atual é física,
  presa a um lugar e depende de alguém lembrar de anotar.
- O quadro resolvia **duas** coisas: lembrar o que dar e **registrar o que já foi dado** para o outro cuidador conferir.
- Que a dor se repete em outras famílias: **Assumption — needs validation via** entrevistas com 5–8 cuidadores familiares.
- Por que as soluções atuais não bastam: **TBD — needs validation via** análise de apps de lembrete existentes
  (o que fazem e o que falta: receita, estoque, família, viagem, revezamento).

## Users
- **Primário: cuidador familiar.** Cuida dos remédios de um ou mais familiares (e muitas vezes dos próprios).
  Quando precisa do app: início de um tratamento contínuo ou complexo de alguém da família, alta hospitalar,
  diagnóstico de doença crônica, criança com antibiótico.
- **Primário (parceiro): segundo cuidador.** Divide o cuidado do mesmo paciente (revezamento, plantão, outro familiar).
  Precisa ver o que já foi dado e registrar o que deu.
- **Secundário: uso pessoal.** Pessoa que controla apenas os próprios remédios de uso contínuo.
- **Not for (agora):** cuidadores **profissionais** com muitos pacientes, clínicas e casas de repouso (foi a origem
  da ideia, mas exige gestão de muitos pacientes, papéis e relatórios; possível expansão futura). Médicos e farmácias.

## Hypothesis
Acreditamos que **um app que centraliza doses, receitas e estoque do cuidador e de seus dependentes, compartilhado entre
os cuidadores**, vai **substituir controles improvisados (quadro, papel, alarmes) e reduzir doses esquecidas ou
duplicadas, receitas vencidas e falta de remédio** para **cuidadores familiares**.
Saberemos que estamos certos quando **≥ 60% dos usuários ativos tiverem ao menos um dependente cadastrado e registrarem
≥ 80% das doses previstas após 30 dias de uso** *(metas iniciais, a validar com os primeiros usuários)*.

## Success Metrics
| Metric | Target | How measured |
|---|---|---|
| Usuários ativos com ≥ 1 dependente | ≥ 60% | Perfis por conta ativa |
| Doses registradas / doses previstas (30 dias) | ≥ 80% | Registros de dose × agenda |
| Tempo até cadastrar o 1º remédio | ≤ 60 s / ≤ 10 interações | Teste de usabilidade + telemetria anônima |
| Pacientes com ≥ 2 cuidadores ativos | TBD — needs validation via piloto | Membros por paciente |
| Doses registradas em dobro (mesmo horário, 2 cuidadores) | ~0 | Conflitos detectados |
| Receitas renovadas antes de vencer (após alerta) | TBD — needs validation via piloto | Receita nova antes do vencimento |
| Retenção D30 | TBD — needs validation via piloto | Coortes |
| Aceite de notificações | TBD — needs validation via piloto | Permissão concedida |

## Scope
**MVP:** cuidador + dependentes, com **cuidado compartilhado entre cuidadores**; cadastro de remédio (lista oficial,
código de barras ou digitado); lembretes; registro de doses com histórico de quem deu; alertas de receita e de estoque;
modo viagem; privacidade conforme a LGPD. Funciona offline e sincroniza quando houver conexão.

**Out of scope**
- Cuidadores profissionais, instituições e muitos pacientes: público e requisitos diferentes; expansão futura.
- Leitura do nome do remédio pela câmera (texto): v1.1. O MVP lê o código de barras.
- Alerta de interação medicamentosa: exige base clínica validada e responsabilidade técnica.
- Compra online e integração com farmácias: fora da tese.
- Prontuário, telemedicina e contato com médicos: fora da tese.
- Relatórios para médicos (PDF de adesão): candidato à v1.x.
- Smartwatch e widgets: pós-MVP.

---

## User Stories

Formato: *Como [persona], quero [ação], para [benefício].* Prioridade: **M** = MVP · **D** = depois.

### E1 — Primeiro acesso e perfis
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-01 | Como **cuidador**, quero começar a usar o app informando só meu nome, para chegar rápido ao cadastro do primeiro remédio. | M | Onboarding em ≤ 2 telas; em seguida, tela Hoje vazia com ação "Adicionar 1º remédio". |
| US-02 | Como **cuidador**, quero cadastrar dependentes (nome, parentesco, nascimento, cor), para controlar os remédios de cada um. | M | Dependente aparece no seletor de perfis e na Família; nome é obrigatório; a cor identifica as doses dele. |
| US-03 | Como **cuidador**, quero editar ou remover um dependente, para manter a família atualizada. | M | Remover pede confirmação explícita e informa que os remédios e o histórico da pessoa serão apagados. |
| US-04 | Como **cuidador**, quero alternar entre "Todos" e uma pessoa específica, para ver só o que interessa no momento. | M | Filtro disponível em Hoje e Remédios. |

### E2 — Cadastro de remédio
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-05 | Como **cuidador**, quero buscar o remédio pelo nome comercial **ou** pelo princípio ativo, para não errar o nome. | M | A busca retorna as apresentações (marca, concentração, forma, embalagem, laboratório) e os genéricos equivalentes. |
| US-06 | Como **cuidador**, quero escanear o código de barras da caixa, para cadastrar sem digitar. | M | A leitura identifica a apresentação exata; o usuário confirma antes de usar; se não encontrar, oferece busca ou digitação. |
| US-07 | Como **cuidador**, quero digitar o remédio à mão quando ele não estiver na lista, para cadastrar manipulados e importados. | M | Informa nome, concentração (opcional) e forma. |
| US-08 | Como **cuidador**, quero indicar se o tratamento é de **uso contínuo** ou **temporário** (com duração), para o app saber quando ele termina. | M | Temporário exige a duração em dias e encerra sozinho ao fim. |
| US-09 | Como **cuidador**, quero informar o tipo de receita (isento, simples, controle especial, antimicrobiano), para receber os alertas certos. | M | Vem pré-selecionado quando a lista oficial informar; o usuário pode trocar. |
| US-10 | Como **cuidador**, quero definir a dose (inclusive frações, como ½ comprimido) e os horários (fixos ou "a cada X horas"), para receber lembretes corretos. | M | Mostra a prévia dos horários gerados. |
| US-11 | Como **cuidador**, quero deixar receita e estoque para depois, para cadastrar rápido. | M | O cadastro pode ser salvo sem receita e sem estoque; o app lembra de completar. |
| US-12 | Como **cuidador**, quero ser avisado se cadastrar dois remédios com o mesmo princípio ativo para a mesma pessoa, para evitar dose dupla. | M | Aviso antes de salvar, com opção de continuar. |
| US-13 | Como **cuidador**, quero editar, encerrar ou excluir um remédio, para refletir mudanças do médico. | M | Encerrar preserva o histórico; excluir pede confirmação. |

### E3 — Lembretes e registro de doses
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-14 | Como **cuidador**, quero ver as doses do dia de todos os meus pacientes em ordem de horário, para saber o que fazer agora. | M | Agrupadas por período; mostra de quem é cada dose; mostra o progresso do dia. |
| US-15 | Como **cuidador**, quero receber uma notificação na hora da dose, inclusive de madrugada, para não esquecer. | M | A notificação mostra paciente, remédio e quantidade; funciona com o app fechado e após reiniciar o celular. |
| US-16 | Como **cuidador**, quero marcar "tomei" direto da notificação, para registrar sem abrir o app. | M | Ações: Tomei / Adiar / Pular. |
| US-17 | Como **cuidador**, quero registrar que a dose foi dada em outro horário, adiar ou pular, para o histórico refletir o que aconteceu. | M | Disponível ao tocar na dose; pular pede motivo (opcional). |
| US-18 | Como **cuidador**, quero ver claramente as doses atrasadas, para agir rápido. | M | Estado "atrasada" visível depois de uma tolerância configurável. |
| US-19 | Como **cuidador**, quero ver o histórico de doses de cada remédio, para conferir o que foi dado (como no quadro). | M | Mostra data, horário previsto, horário real, status e **quem registrou**. |
| US-20 | Como **cuidador**, quero que o estoque seja descontado ao marcar "tomei", para não precisar contar comprimidos. | M | Desmarcar ou corrigir devolve a quantidade ao estoque. |

### E4 — Receita
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-21 | Como **cuidador**, quero registrar a receita (data de emissão, validade, médico, foto), para o app acompanhar o vencimento. | M | A validade vem sugerida pelo tipo de receita e pode ser editada. |
| US-22 | Como **cuidador**, quero ser avisado antes de a receita vencer, para marcar consulta a tempo. | M | Alerta X dias antes (padrão 7, configurável por remédio); destaque quando vencida. |
| US-23 | Como **cuidador**, quero registrar uma nova receita a partir do alerta, para renovar em poucos toques. | M | ≤ 3 toques do alerta ao registro salvo. |

### E5 — Estoque
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-24 | Como **cuidador**, quero saber até quando o remédio dura, para comprar a tempo. | M | Mostra a quantidade e a data em que acaba; tratamento temporário mostra "suficiente até o fim" quando for o caso. |
| US-25 | Como **cuidador**, quero ser avisado quando o estoque estiver acabando, para não ficar sem remédio. | M | Alerta X dias antes (padrão 7, configurável). |
| US-26 | Como **cuidador**, quero registrar que comprei mais (em caixas ou unidades), para atualizar o estoque rápido. | M | Prévia do novo estoque e da nova data em que acaba. |

### E6 — Viagem
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-27 | Como **cuidador**, quero informar as datas da viagem e quem vai, para saber quanto de cada remédio levar. | M | Considera os dias da ida à volta (inclusive) + margem de segurança (padrão 2 dias). |
| US-28 | Como **cuidador**, quero ver o que falta comprar antes de viajar, para não ficar sem remédio fora de casa. | M | Projeta o estoque até a partida; mostra a falta por remédio e oferece "Comprei mais". |
| US-29 | Como **cuidador**, quero ser avisado se uma receita vence antes ou durante a viagem, para renovar antes. | M | Aviso no item, com acesso a "Nova receita". |
| US-30 | Como **cuidador**, quero marcar o que já separei na mala e compartilhar a lista, para não esquecer nada. | M | Checklist persistente; compartilhamento como texto. |
| US-31 | Como **cuidador**, quero ver minhas viagens futuras e passadas, para reabrir ou ajustar. | M | Lista com estado vazio e "Nova viagem". |

### E7 — Cuidado compartilhado
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-32 | Como **cuidador**, quero convidar outro cuidador para um paciente, para dividirmos o cuidado. | M | Convite por link ou código; o convidado vê apenas os pacientes compartilhados com ele. |
| US-33 | Como **segundo cuidador**, quero ver em tempo real as doses que o outro já deu, para não dar em dobro. | M | A dose registrada aparece para todos com "dado por [nome] às HH:MM". |
| US-34 | Como **cuidador**, quero ser impedido de registrar uma dose que outro cuidador já registrou, para evitar dose dupla. | M | Se outro já registrou, o app avisa e mostra quem e quando, em vez de duplicar. |
| US-35 | Como **cuidador**, quero registrar doses sem internet, para não depender de sinal. | M | O registro offline sincroniza ao reconectar; conflitos são mostrados ao usuário. |
| US-36 | Como **cuidador**, quero que o lembrete de uma dose já dada por outro cuidador seja cancelado, para não receber alarmes falsos. | M | Ao sincronizar a dose como dada, o lembrete pendente nos outros aparelhos é cancelado. |
| US-37 | Como **cuidador principal**, quero remover o acesso de outro cuidador, para controlar quem vê os dados. | M | Remoção imediata; o histórico mantém o autor dos registros. |
| US-38 | Como **cuidador**, quero ser avisado quando uma dose de um paciente compartilhado ficar atrasada, para que alguém aja. | D | Alerta a todos os cuidadores depois da tolerância. |

### E8 — Conta, privacidade e ajustes
| ID | História | Prio | Critérios de aceite |
|---|---|---|---|
| US-39 | Como **cuidador**, quero criar uma conta para compartilhar e não perder os dados ao trocar de celular. | M | Sem conta, o uso individual continua possível; a conta é exigida para compartilhar. |
| US-40 | Como **usuário**, quero entender e consentir com o uso dos dados de saúde, para confiar no app. | M | Consentimento explícito e específico antes de armazenar dados de saúde; política de privacidade acessível. |
| US-41 | Como **usuário**, quero exportar e apagar todos os meus dados, para exercer meus direitos. | M | Exportação em formato legível; exclusão definitiva com confirmação. |
| US-42 | Como **usuário**, quero ajustar as antecedências dos alertas e o texto grande, para adaptar o app a mim. | M | Configurações aplicadas a remédios novos; texto grande escala a interface. |
| US-43 | Como **usuário**, quero usar o app no modo escuro. | D | Segue o sistema. |

---

## Functional Requirements

### Perfis e acesso
- **RF-01** Cadastrar, editar e remover perfis: um titular e N dependentes. O titular não pode ser removido.
- **RF-02** Remover um dependente exige confirmação e apaga os remédios, receitas e histórico dele.
- **RF-03** Filtrar as telas Hoje e Remédios por perfil ou "Todos".
- **RF-04** Criar conta e autenticar. O uso individual sem conta é permitido; compartilhar exige conta.

### Catálogo e cadastro de remédios
- **RF-05** Disponibilizar um catálogo oficial de medicamentos pesquisável por nome comercial e princípio ativo, também offline.
- **RF-06** Identificar a apresentação pelo código de barras da embalagem.
- **RF-07** Permitir o cadastro manual de remédio fora do catálogo.
- **RF-08** Armazenar para cada remédio: nome comercial, princípio ativo, concentração, forma, unidade, tamanho da embalagem,
  tipo de tratamento, tipo de receita, dose por tomada, agenda, início, duração (se temporário), estoque e observações.
- **RF-09** Pré-preencher a forma, a embalagem e o tipo de receita a partir do catálogo, com edição permitida.
- **RF-10** Avisar sobre um princípio ativo duplicado no mesmo paciente.
- **RF-11** Editar, encerrar (arquivar com histórico) e excluir remédios.

### Agenda, lembretes e doses
- **RF-12** Gerar as doses a partir de horários fixos ou de um intervalo em horas, respeitando o início e o fim do tratamento.
- **RF-13** Notificar cada dose no horário, com as ações Tomei / Adiar / Pular.
- **RF-14** Registrar a dose com status (tomada, pulada, adiada), horário previsto, horário real, **autor** e quantidade.
- **RF-15** Descontar o estoque ao registrar "tomada" e devolver a quantidade ao corrigir. Registrar de novo não desconta em dobro.
- **RF-16** Marcar a dose como atrasada depois de uma tolerância configurável.
- **RF-17** Exibir o histórico de doses por remédio e por paciente.

### Receita
- **RF-18** Registrar as receitas (emissão, validade, médico, foto) com histórico. A vigente é a de emissão mais recente.
- **RF-19** Sugerir a validade conforme o tipo de receita, com edição permitida.
- **RF-20** Alertar sobre a renovação na data **vencimento − antecedência** (padrão 7 dias) e sinalizar a receita vencida.

### Estoque
- **RF-21** Calcular a data em que o estoque acaba e alertar com antecedência configurável (padrão 7 dias).
- **RF-22** Registrar compras em embalagens ou unidades, com prévia do resultado.

### Viagem
- **RF-23** Calcular a quantidade por remédio para a viagem: doses da ida até a volta (inclusive) + margem, contando apenas
  os tratamentos ativos no período, arredondando para cima e convertendo em embalagens.
- **RF-24** Projetar o estoque até a partida e indicar a falta por remédio.
- **RF-25** Sinalizar receitas que vencem antes ou durante a viagem.
- **RF-26** Manter o checklist da mala, a lista de viagens e o compartilhamento da lista como texto.

### Cuidado compartilhado
- **RF-27** Convidar cuidadores para um paciente (link ou código) e revogar o acesso.
- **RF-28** Sincronizar remédios, receitas, estoque e doses entre os cuidadores do paciente.
- **RF-29** Garantir **um único registro por dose** (paciente + remédio + horário previsto). Um registro concorrente informa quem já registrou.
- **RF-30** Funcionar offline e sincronizar ao reconectar, expondo os conflitos ao usuário.
- **RF-31** Cancelar os lembretes pendentes de uma dose já registrada por outro cuidador.

### Alertas e ajustes
- **RF-32** Central de alertas: receitas, estoque, doses atrasadas e tratamentos terminando.
- **RF-33** Configurar as antecedências padrão, a tolerância de atraso, o reaviso e o texto grande.
- **RF-34** Exportar e apagar todos os dados do usuário.

### Regras de negócio (já validadas por testes no domínio)
- **RN-01** Um tratamento temporário termina em início + duração (exclusivo). Ex.: 8/8h por 7 dias = 21 doses.
- **RN-02** O alerta de renovação é baseado **somente** na validade da receita. O estoque baixo é um alerta separado.
- **RN-03** O alerta de renovação nunca é anterior à data de emissão.
- **RN-04** O estoque nunca fica negativo.
- **RN-05** A quantidade da viagem é arredondada para cima (ex.: 3,5 comprimidos → 4).

---

## Non-Functional Requirements

| ID | Categoria | Requisito |
|---|---|---|
| RNF-01 | Disponibilidade | Lembretes, registro de doses e consulta funcionam **100% offline**. |
| RNF-02 | Confiabilidade | A notificação dispara em até **1 min** do horário previsto, com o app fechado e após reiniciar o aparelho; tolera as restrições de bateria do sistema e orienta o usuário quando necessário. |
| RNF-03 | Corretude | As regras de cálculo (doses, estoque, receita, viagem) têm testes automatizados com **≥ 90% de cobertura** e passam em fusos horários diferentes. |
| RNF-04 | Consistência | Nenhuma dose é registrada em duplicidade entre cuidadores (RF-29). Os conflitos offline nunca são resolvidos em silêncio. |
| RNF-05 | Sincronização | Online, um registro de dose fica visível aos demais cuidadores em **≤ 10 s**. |
| RNF-06 | Desempenho | Abrir o app até a tela Hoje em **≤ 2 s**; resultados da busca no catálogo em **≤ 300 ms** com o catálogo completo. |
| RNF-07 | Usabilidade | Cadastrar o 1º remédio em **≤ 60 s / ≤ 10 interações** (teste com usuários). |
| RNF-08 | Acessibilidade | WCAG 2.2 nível AA: contraste, alvos de toque ≥ 44 pt, texto mínimo de 14 pt, compatível com leitores de tela e com o tamanho de fonte do sistema. |
| RNF-09 | Privacidade (LGPD) | Dados de saúde são **dados pessoais sensíveis**: consentimento explícito e específico, minimização, finalidade declarada, exportação e exclusão, política de privacidade, registro de quem acessou ou alterou. Base legal e papéis (controlador/operador): **TBD — needs validation via** assessoria jurídica. |
| RNF-10 | Segurança | Dados criptografados em trânsito e em repouso no servidor; acesso de cada cuidador restrito aos pacientes compartilhados com ele; sessão revogável. |
| RNF-11 | Auditoria | Todo registro de dose e alteração de remédio guarda o autor e o horário. |
| RNF-12 | Plataformas | iOS e Android. Versões mínimas: **TBD — needs validation via** base de aparelhos do público-alvo. |
| RNF-13 | Localização | Português do Brasil; formatos de data e número brasileiros; horários no fuso local do aparelho. |
| RNF-14 | Segurança do paciente | O app informa que **não substitui orientação médica**; nunca sugere doses nem altera a prescrição. |
| RNF-15 | Manutenibilidade | O catálogo de medicamentos é atualizável sem nova versão do app. |
| RNF-16 | Regulatório | Confirmar que o produto **não** se enquadra como software dispositivo médico (SaMD) na ANVISA. **TBD — needs validation via** consulta regulatória. |

---

## Delivery Milestones
<!-- Status: pending | in-progress | complete -->

| # | Milestone | Outcome | Status | Plan |
|---|---|---|---|---|
| 1 | Fundação e regras de cálculo | Cálculos de dose, estoque, receita e viagem corretos e testados; dados locais persistidos | complete | docs/PLAN.md |
| 2 | Telas fechadas | Todas as telas desenhadas e aprovadas, incluindo os itens da auditoria e as do cuidado compartilhado | in-progress | — |
| 3 | Perfis e cadastro de remédios | Cuidador cadastra dependentes e remédios por busca, código de barras ou digitação | complete | docs/PLAN.md |
| 4 | Lembretes e registro de doses | Cuidador recebe os lembretes e registra as doses com histórico | complete | docs/PLAN.md |
| 5 | Alertas de receita e estoque | Cuidador é avisado antes da receita vencer e do remédio acabar | complete | docs/PLAN.md |
| 6 | Modo viagem | Cuidador sabe quanto levar e o que comprar antes de viajar | complete | docs/PLAN.md |
| 7 | Conta e cuidado compartilhado | Dois ou mais cuidadores veem e registram as doses do mesmo paciente, sem duplicar | pending | — |
| 8 | Privacidade e piloto | Conformidade LGPD validada; piloto com 5–8 cuidadores medindo as metas | pending | — |

## Open Questions
- [ ] O catálogo oficial (lista CMED/ANVISA) traz código de barras, tarja e apresentação? Qual é a licença de uso?
- [ ] Prazos de validade por tipo de receita: confirmar com um farmacêutico.
- [ ] Quem é o "dono" de um paciente compartilhado (quem pode excluir, convidar ou remover outros cuidadores)?
- [ ] Quando dois cuidadores registram a mesma dose offline, qual registro vale e como avisar?
- [ ] O paciente que é adulto e capaz precisa consentir com o compartilhamento dos dados dele? (LGPD)
- [ ] O app se enquadra como SaMD (ANVISA)?
- [ ] Modelo de negócio: gratuito, assinatura familiar, freemium? Isso afeta o custo do servidor.
- [ ] Versões mínimas de iOS e Android do público-alvo.
- [ ] O cuidador profissional (origem da ideia) vira um plano futuro? Quais sinais indicariam isso?

## Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Notificações atrasadas ou bloqueadas pelo sistema (economia de bateria, limite de agendamentos) | Alta | Alto | Reagendamento contínuo, orientação ao usuário, testes em aparelhos reais |
| Erro de cálculo (dose, estoque, viagem) levar a erro de medicação | Média | Alto | Regras isoladas e testadas; usuário confirma; aviso "não substitui orientação médica" |
| Conflitos de sincronização causarem dose dupla | Média | Alto | Registro único por dose; conflitos sempre visíveis |
| Não conformidade com a LGPD (dado sensível) | Média | Alto | Consentimento explícito, minimização, revisão jurídica antes do piloto |
| Catálogo sem licença de uso ou sem código de barras | Média | Médio | Validar a fonte antes do Milestone 3; cadastro manual como alternativa |
| O escopo do compartilhamento atrasar o lançamento | Média | Médio | Construir local primeiro (já feito) e a sincronização como milestone isolado |
| Público idoso ou cuidador com baixa familiaridade digital | Média | Médio | Acessibilidade AA, texto grande, testes com usuários reais |
| Enquadramento regulatório como dispositivo médico | Baixa | Alto | Consulta regulatória; não sugerir nem alterar doses |

---
*Status: APPROVED (09/12/2026, via Plan Canvas) — requirements only. Implementation planning via /plan.*
