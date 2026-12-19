# Servidor do CareClock: contrato

Etapa 2 da [Fase 7](FASE-7.md). Este documento é o contrato entre o banco (`supabase/migrations`), os testes (`supabase/tests`)
e o sincronizador do app (etapa 3). Se o código e este texto divergirem, um dos dois está errado.

## Regras gerais

1. **Nenhuma escrita direta.** O papel `authenticated` só tem `SELECT` nas tabelas. Toda mudança passa por uma função (RPC).
2. **`anon` não acessa nada:** nem tabela, nem função, nem arquivo. Única exceção: a pasta pública `catalog` (só leitura, só dados abertos da ANVISA; ver [Catálogo](#catálogo-de-medicamentos)).
3. Todas as tabelas de `public` têm RLS. A pessoa só vê linhas de pacientes em que é membro ativo.
4. Paciente inexistente e paciente sem acesso dão **o mesmo erro** (`not_found`), para não revelar que ele existe.
5. Ids (uuid) são gerados no aparelho. **Reenviar a mesma chamada não duplica nada** e devolve o mesmo resultado.
6. O servidor define o autor e a versão. Esses campos nunca são aceitos do aparelho.
7. O servidor confere os tamanhos e limites dos campos. Campo desconhecido em `p_data` é erro `invalid`.

Erros são exceções com `message` igual ao código: `not_authenticated` (sem login), `not_found`, `forbidden` (é membro, mas o papel não permite),
`invalid`, `limit`, `consent_required` (só em `create_patient` e `accept_invite`: a pessoa ainda não aceitou os termos),
`self_exists` (só em `create_patient` com `p_is_self`: a conta já tem um "eu"). Resultados de negócio esperados (dose já registrada, convite vencido) **não** são erros: voltam em `status`.

## Papéis

| Ação | Cuidador principal (`PRINCIPAL`) | Convidado (`CAREGIVER`) |
|---|---|---|
| Ver tudo do paciente | sim | sim |
| Registrar dose, compra, receita e foto; resolver conflito | sim | sim |
| Desfazer dose | qualquer uma | só a que ele registrou, e nunca depois de uma decisão `USE_SECOND` |
| Mudar paciente, remédio, dose, horário; contar estoque; excluir remédio ou receita | sim | não |
| Convidar, cancelar convite, remover cuidador, passar o papel, apagar paciente | sim | não |
| Sair do cuidado | não (passa o papel antes) | sim |

Há sempre exatamente um principal ativo por paciente.

Conta apagada: o convidado sai do cuidado e o nome fica no histórico. A conta do principal não pode ser apagada antes de ele passar o papel
ou apagar o paciente (`principal_must_transfer`).

Limites (`limit`): 20 pacientes como principal, 20 membros e 500 remédios por paciente, 10 convites pendentes,
20 versões de termos aceitas por conta. Fotos: 200 arquivos por paciente (cerca de 1 GB); acima disso o envio é recusado pelo Storage.

## Tabelas (`public`)

Todas têm `patient_id` e `version bigint`, exceto `patients`, cujo `version` é o contador do paciente.

- `patients`: `id, name, relationship, birth_date, color, time_zone, version, created_at, updated_at`
- `members`: `id, patient_id, user_id, role, display_name, joined_at, removed_at, version`. Quem sai continua na tabela com `removed_at`, para o histórico manter o nome do autor.
  **`user_id` (a conta) não sai pela API**, nem para o principal, nem a própria: sem permissão nessa coluna, ler, filtrar ou ordenar por ela é recusado (`select=*` também; peça as colunas). `pull_changes` traz os membros sem ela. O app identifica cuidadores pelo `member_id` e a própria pessoa por `my_patients`.
- `medications`: `id, patient_id, name, active_ingredient, catalog_id, strength, unit, treatment_type, prescription_type, starts_at, duration_days, schedule_kind, schedule_times (jsonb), interval_hours, dose_amount, units_per_package, low_stock_lead_days, renewal_lead_days, instructions, archived, ended_on, created_at, updated_at, updated_by, version`
- `prescriptions`: `id, patient_id, medication_id, issued_on, validity_days, prescriber, photo_path, created_at, created_by, version`
- `dose_records`: `id, patient_id, medication_id, dose_key, scheduled_at, status (TAKEN|SKIPPED), amount, taken_at, note, recorded_at, recorded_by, stock_applied, stock_clock, version`. Único por `(medication_id, dose_key)` e por `(medication_id, scheduled_at)`.
- `dose_conflicts`: segundo registro da mesma dose, feito sem internet. `id, patient_id, medication_id, dose_record_id, status, amount, taken_at, note, recorded_at, recorded_by, deducts_stock, stock_applied, stock_clock, resolution (null|KEEP_FIRST|USE_SECOND|BOTH), replaced (o registro substituído em USE_SECOND), resolved_by, resolved_at, version`
- `stock_movements`: `id, patient_id, medication_id, kind (COUNT|PURCHASE|DOSE), amount, clock, created_by, created_at, version`. Só cresce.
- `tombstones`: `id, patient_id, kind (medication|prescription|dose_record|dose_conflict), deleted_at, deleted_by, version`. A linha original some de verdade; fica só o id. Marcar de novo algo já marcado não gasta versão nem gera aviso.

`updated_by`, `created_by`, `recorded_by`, `resolved_by` e `deleted_by` apontam para `members.id`, não para o usuário.

Convites, tentativas, fotos a apagar, aceites dos termos (`consents`) e a marca do paciente "eu" (`self_patients`) ficam no esquema `private`, fora da API.

## Funções (`POST /rest/v1/rpc/<nome>`)

### Conta

- `record_consent(p_version text) → {status:'ok'}`. Guarda o aceite dos termos ([CONTA.md](CONTA.md), item 1; versão atual `conta-2026-12`). Repetir a mesma versão não faz nada e mantém a data do primeiro aceite. Versão nula, vazia, só com espaços ou com mais de 40 caracteres: `invalid`. Mais de 20 versões diferentes por conta: `limit`. Só pelo rpc direto: em `push` dá `{error:'invalid'}`. Ninguém lê os aceites pela API, nem os próprios. Apagar a conta apaga os aceites.

### Paciente e cuidadores

- `create_patient(p_id uuid, p_display_name text, p_data jsonb, p_is_self boolean default false) → {status:'ok', member_id}`. `p_data`: `name, relationship, birth_date, color, time_zone`. `time_zone` é obrigatório e precisa existir. Quem cria vira principal. Sem nenhum aceite de termos (de qualquer versão): `consent_required`. Limite: 20 pacientes por pessoa (`limit`). Id já usado por paciente alheio ou já apagado: `not_found`.
  - `p_is_self`: o paciente é a própria pessoa ("eu"). No máximo um "eu" por conta: o segundo dá `self_exists` (direto e em `push`), e nada é criado. Nulo vale falso. Reenviar a mesma criação devolve o mesmo resultado e não muda a marca.
  - A marca é da conta, não do paciente: só aparece em `my_patients` de quem a criou, nunca em `pull_changes` nem na tabela `members`.
  - Ela some, e libera um novo "eu", quando a pessoa deixa de ser principal ativa do paciente: paciente apagado, papel passado a outro (e depois saída ou remoção), conta apagada. Voltar a ser principal não devolve a marca.
- `update_patient(p_patient uuid, p_data jsonb) → {status:'ok'}`. Principal. Altera só os campos enviados.
- `delete_patient(p_patient uuid) → {status:'ok'}`. Principal. Apaga tudo, para todos.
- `create_invite(p_patient uuid) → {status:'ok', invite_id, code, expires_at}`. Principal. Código de 8 caracteres no formato `XXXX-XXXX`, alfabeto `23456789ABCDEFGHJKMNPQRSTVWXYZ`, válido por 48 h, uso único. O código só aparece nesta resposta; o banco guarda um hash. Máximo de 10 convites pendentes (`limit`).
- `list_invites(p_patient uuid) → [{invite_id, created_at, expires_at}]`. Principal. Só pendentes.
- `revoke_invite(p_invite uuid) → {status:'ok'}`. Principal.
- `preview_invite(p_code text) → {status:'ok', patient_name, invited_by}` ou `{status}` com `invalid_code` | `too_many_attempts`. Aceita minúsculas, espaços e falta do hífen.
- `accept_invite(p_code text, p_display_name text) → {status:'ok', patient_id, member_id}`, `already_member`, `invalid_code` ou `too_many_attempts`. Sem nenhum aceite de termos: `consent_required`, antes de olhar o código (não gasta o convite nem conta tentativa). `preview_invite` não exige o aceite. Código vencido, usado, cancelado ou inexistente: sempre `invalid_code`. Máximo de **10 códigos errados por hora** por usuário, somando `preview` e `accept`. Quem já foi removido pode voltar com um novo convite e recupera o mesmo `member_id`. `already_member` não gasta o convite.
- `remove_member(p_patient uuid, p_member uuid) → {status:'ok'}`. Principal; não pode remover a si mesmo (`forbidden`). Efeito imediato.
- `leave_patient(p_patient uuid) → {status:'ok'}`. Convidado. Principal recebe `forbidden`.
- Quem deixa o cuidado por qualquer caminho (removido, saiu, conta apagada) tem os convites abertos que criou cancelados na hora.
- `transfer_principal(p_patient uuid, p_member uuid) → {status:'ok'}`. Principal passa o papel a um convidado ativo e vira convidado. Os convites pendentes são cancelados.

### Remédios, receitas e estoque

- `save_medication(p_patient uuid, p_id uuid, p_data jsonb) → {status:'ok'|'deleted'}`. Principal. Cria ou altera; ao criar, os campos obrigatórios precisam vir. `deleted`: já foi excluído, e não ressuscita. `p_data` aceita as colunas de conteúdo da tabela (de `name` a `ended_on`).
- `delete_medication(p_id uuid) → {status:'ok'}`. Principal. Leva junto receitas, doses, conflitos e estoque.
- `add_prescription(p_id uuid, p_medication uuid, p_issued_on date, p_validity_days int, p_prescriber text, p_photo_path text) → {status:'ok'|'deleted'}`. Qualquer membro. `p_photo_path` só pode ser nulo ou `<patient_id>/<p_id>.jpg`.
- `delete_prescription(p_id uuid) → {status:'ok'}`. Principal.
- `add_stock_movement(p_id uuid, p_medication uuid, p_kind text, p_amount numeric, p_clock bigint) → {status:'ok'|'deleted'}`. `PURCHASE` (> 0): qualquer membro. `COUNT` (≥ 0): principal. `DOSE` não é aceito aqui (`invalid`).

`clock` é a hora do movimento em ms. No futuro, vira a hora do servidor, sempre depois do último movimento do remédio; em dose registrada com internet, uma hora mais de 5 min atrasada também, e ela entra sempre depois do último movimento do remédio.
**Hora reservada do estorno:** o estorno de uma dose entra em `stock_clock - 1`, então essa hora fica sempre livre, como no app (`src/db/stock.ts`). Um desconto de dose só entra onde a hora anterior e a própria estão livres (senão anda 1 ms para frente); outro movimento que cairia na hora reservada de um desconto anda 1 ms para trás. O desconto adiado de um conflito procura hora livre quando é decidido. O `clock` gravado é sempre o real: `stock_clock` da dose e do conflito acompanham o movimento.
Um relógio atrasado o servidor não consegue perceber sozinho: **o app corrige a hora pela diferença com o servidor antes de enviar**.

### Doses

- `record_dose(p_id uuid, p_medication uuid, p_scheduled_at timestamptz, p_status text, p_amount numeric, p_taken_at timestamptz, p_note text, p_recorded_at timestamptz, p_movement_id uuid, p_clock bigint, p_offline boolean)`. Qualquer membro.
  - O **servidor** calcula `dose_key`: horários fixos → horário local do paciente (`2026-12-12T20:00`); intervalo → UTC (`2026-12-12T23:00Z`).
  - Mesmo `p_id` com outro `p_scheduled_at`: `invalid`.
  - `p_movement_id` nulo = não mexe no estoque (histórico antigo). Só vale para `TAKEN`; o movimento é `DOSE` com `-p_amount`.
  - `TAKEN` exige `p_taken_at`; `SKIPPED` ignora `p_taken_at` e `p_movement_id`. `p_scheduled_at` até 2 dias no futuro.
  - `{status:'ok', record_id}`: aceita.
  - `{status:'already_recorded', record_id, recorded_by, recorded_by_name, record_status, taken_at, recorded_at}`: outra já existe e `p_offline` é falso, ou os dois registros são `SKIPPED`. Nada é gravado.
  - `{status:'conflict', conflict_id, record_id}`: outra já existe e `p_offline` é verdadeiro (a dose já foi dada de fato: sem internet, ou a pessoa confirmou "já dei" depois de um `already_recorded`). O segundo registro fica guardado em `dose_conflicts`, **sem** mexer no estoque, até alguém decidir.
  - `{status:'already_resolved', conflict_id, record_id, resolution}`: reenvio de um segundo registro cujo conflito já foi decidido. Nada muda; não é uma nova pergunta.
  - `{status:'deleted'}`: este registro ou o remédio já foi excluído.
  - Com chamadas simultâneas, exatamente uma recebe `ok`.
- `undo_dose(p_record uuid, p_movement_id uuid) → {status}`. Autor ou principal. `p_movement_id` é obrigatório (`invalid`) e identifica o pedido: repetir com o mesmo dá `ok` sem desfazer outra vez. `ok`: excluída; devolve ao estoque se tinha descontado, no momento do desconto original (uma contagem feita depois continua valendo). `conflict_open`: há conflito sem decisão. Se um conflito foi resolvido como `BOTH`, o segundo registro assume o lugar do desfeito (mesmo `record_id`) e só a quantidade do primeiro volta ao estoque.
  `p_record` também pode ser o id de um conflito **sem decisão**, e só o autor dele pode: o segundo registro é retirado (tombstone `dose_conflict`), sem mexer no estoque.
- `resolve_conflict(p_conflict uuid, p_resolution text) → {status:'ok'|'already_resolved', resolution}`. Qualquer membro.
  - `KEEP_FIRST`: vale o primeiro; nada muda no estoque.
  - `USE_SECOND`: os dados do segundo substituem os do primeiro; o desconto do primeiro é devolvido e o do segundo entra, cada um no seu momento.
  - `BOTH`: a dose foi dada duas vezes; só se os dois forem `TAKEN` (`invalid`). O estoque desconta também a segunda, no momento dela.

### Sincronização

- `my_patients() → [{patient_id, member_id, role, version, is_self}]`: pacientes ativos da pessoa. `is_self` só é verdadeiro no "eu" dela. Paciente que sumiu da lista deve ser apagado do aparelho.
- `pull_changes(p_patient uuid, p_after bigint) → {patient, version, next, done, members, medications, prescriptions, dose_records, dose_conflicts, stock_movements, tombstones}`. Linhas com `p_after < version ≤ next`, no máximo 500 versões por vez; repetir com `p_after = next` até `done`. Exceção: `members` e `medications` vêm todos os de `version > p_after`, para uma dose nunca chegar antes do remédio dela.
- `push(p_operations jsonb) → [resultado]`. Até 100 operações `{fn, args}` em ordem, numa só transação. Cada resultado é o da função ou `{error: código}`; um erro do contrato desfaz só aquela operação. `fn` fora da lista: `{error:'invalid'}`. `not_authenticated` derruba o lote inteiro. Reenviar o lote dá o mesmo estado final. Aceita: `create_patient` (com `p_is_self`), `update_patient`, `delete_patient`, `leave_patient`, `save_medication`, `delete_medication`, `add_prescription`, `delete_prescription`, `add_stock_movement`, `record_dose`, `undo_dose`, `resolve_conflict`.
- Cada linha alterada recebe uma versão nova e única do paciente. As versões só ficam visíveis em ordem: ler até a versão N garante ter visto tudo até N.
- Aviso em tempo real: canal privado `patient:<patient_id>`, evento `changed`, conteúdo só `{"version": N}`. Uma transação gera um só aviso, com a versão final. Só membro ativo entra. Ninguém envia pelo app.

### Fotos

Pasta privada `prescriptions`: só JPEG, até 5 MB, caminho `<patient_id>/<prescription_id>.jpg`. Membro ativo lê e envia; ninguém substitui um arquivo existente.
Foto que nenhuma receita usa: só quem a enviou ou o principal apaga. Foto de receita excluída não abre mais, mesmo antes da limpeza do arquivo (etapa 7).
No máximo 200 arquivos por paciente; os de receitas excluídas contam até a limpeza.
O app baixa a foto com o login da pessoa. **Links assinados são proibidos**: funcionariam sem login e depois da remoção. Também não há cópia, movimentação, S3 nem TUS.

### Catálogo de medicamentos

Contrato do app em [CATALOGO.md](CATALOGO.md) ("Atualização sem nova versão"). Migração: `20261217000001_catalogo.sql`. Testes: `tests/catalog.test.mjs`.

- Pasta **pública** `catalog`: qualquer um baixa, sem login e sem chave, por `<SUPABASE_URL>/storage/v1/object/public/catalog/<arquivo>`.
  Só JSON (`application/json`), até 20 MiB por arquivo. **Nunca dado de pessoa**: só o catálogo gerado dos dados abertos da ANVISA/CMED.
- Nenhuma política do Storage cita essa pasta: `anon` e `authenticated` não enviam, não trocam, não movem, não copiam e não apagam.
  Só a chave secreta (`service_role`) escreve, pelo publicador. A pasta `prescriptions` continua privada.
- Arquivos:
  - `catalog/<version>.json`: o `catalogo.json` como saiu do gerador. Uma versão publicada **nunca muda** (o app só baixa versão nova).
    Guardado com `cache-control: max-age=31536000, immutable`.
  - `catalog/latest.json`: `{ version, url, sha256, size, generatedAt }`. `url` é o endereço público completo do arquivo da versão;
    `sha256` (hex) e `size` (bytes) são do arquivo exatamente como está no servidor. `cache-control: max-age=60`.
- O limite geral do Storage (`storage.file_size_limit` em `config.jsonc`) é 20 MiB, para caber o catálogo. As fotos têm o limite próprio de 5 MB.

**Publicador** (`scripts/catalog/publish.mjs`, Node, sem dependências):

1. Confere o arquivo: JSON válido, `version` só com letras, números, `.`, `_` e `-`, `generatedAt` com data, `entries` não vazio, até 20 MiB.
2. Calcula sha256 e tamanho e envia `catalog/<version>.json`. Se a versão já existe com o mesmo conteúdo, segue; com outro conteúdo, **para com erro**
   (gere com outra `version`, ex.: `2026-12.2`).
3. Baixa o arquivo pelo endereço público e confere o sha256.
4. Só então troca `catalog/latest.json`. Se algo falhar antes, `latest.json` continua apontando para a versão anterior, completa.

```bash
# servidor local (lê endereço e chave de `supabase status`)
sh supabase/local.sh publish assets/catalog/catalogo.json

# servidor publicado: chave só no ambiente, nunca em arquivo do git
SUPABASE_URL=https://<projeto>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<chave secreta> \
  node scripts/catalog/publish.mjs assets/catalog/catalogo.json
```

Sem `SUPABASE_URL` ou sem `SUPABASE_SERVICE_ROLE_KEY`, para com erro e não envia nada.

**Atualizar todo mês:**

1. Baixar as planilhas do mês (lista PMC da CMED e dados abertos da ANVISA; ver [CATALOGO.md](CATALOGO.md), "Fontes").
2. Rodar o gerador: sai um `assets/catalog/catalogo.json` novo, com `version` do mês (ex.: `2027-01`).
3. Testar no servidor local: `sh supabase/local.sh publish assets/catalog/catalogo.json`.
4. Publicar no servidor de verdade (comando acima). O app pega a versão nova na próxima conferência diária.
5. Opcional: pôr o `catalogo.json` novo no git, para a próxima versão do app já sair com ele embutido.

Versões antigas ficam na pasta (cada uma tem alguns MB). Apagar as muito velhas é seguro, desde que não seja a do `latest.json`.

## Login

Só por código de e-mail ([CONTA.md](CONTA.md)): `POST /auth/v1/otp {email}` cria a conta se ela não existe e manda o código;
`POST /auth/v1/verify {email, token, type:'email'}` devolve a sessão. Configuração em `supabase/config.jsonc`:

- Código de 6 dígitos, válido por 600 s, uso único. Cadastro aberto, sem senha e sem link de confirmação (o código já prova o e-mail).
- Outro código para o mesmo e-mail só depois de 60 s (429). Verificações: 30 a cada 5 min por endereço IP (429).
  Um código errado não invalida o código certo.
- E-mails em português, em `supabase/templates/`: só o código, sem link e sem nenhum dado de saúde.
- No servidor local, os e-mails caem no Mailpit (`http://127.0.0.1:54324`) e não saem do computador.

## Limites conhecidos

- Contagem `planned`/`estimated` da API é recusada (`forbidden`): usa estatísticas do banco inteiro. Use `exact`.
- Textos livres aceitam caracteres invisíveis. Horário da dose e do registro vêm do aparelho; autor e versão são do servidor.
- **Horário alterado enquanto um celular estava sem internet:** 20:00 e 20:30 viram duas doses diferentes, sem conflito no servidor. O app avisa quando houver duas doses dadas muito próximas (etapa 5).
- Duas doses no mesmo instante são a mesma, ainda que o fuso do paciente tenha mudado entre uma e outra. O app deve seguir a mesma regra ao receber dados.
- Perdida a resposta de `accept_invite` ou `transfer_principal`, reenviar dá `invalid_code` ou `forbidden`. O app confere `my_patients` antes de mostrar erro.
- Reutilizar em qualquer função um id que pertence a outro paciente dá `not_found` ou `invalid`, sem alterar nada.
- Quem foi removido com o canal de tempo real aberto pode receber números de versão até reconectar. Não há dado de saúde neles.
- O nome de exibição é livre. A tela deve distinguir cuidadores pelo `member_id`, não só pelo nome.
- O limite de verificações de código é por endereço IP, não por e-mail: quem usa muitos endereços tenta mais vezes (30 a cada 5 min em cada um,
  contra 1 milhão de códigos possíveis em 10 min). Na publicação (etapa 7), conferir se o plano do Supabase permite apertar isso e ligar captcha.
- Mudança em `config.jsonc` ou nos modelos de e-mail só vale depois de reiniciar o servidor local (`stop` e `start`); `reset` não basta.

## Pendências para publicar (etapas 7 e 8)

- **Catálogo.** No projeto publicado, conferir no painel do Supabase que o limite geral de arquivo do Storage é pelo menos 20 MiB
  (o de `config.jsonc` vale só aqui) e que a pasta `catalog` foi criada pela migração como pública.

- **Limpeza das fotos.** Apagar receita ou paciente só põe a foto em `private.photos_to_delete`; o arquivo fica no Storage (sem acesso, mas
  ocupando espaço e contando no limite de 200). Arquivos não se apagam com segurança por SQL (o Storage recusa e deixaria o arquivo órfão):
  a limpeza precisa de uma tarefa no servidor que use a API do Storage com a chave secreta (etapa 7). Ids de pacientes apagados já não são reaproveitados.
- **Limites de e-mail e de tentativas do código.** Os valores de `config.jsonc` valem só aqui. No servidor publicado, conferir os limites do plano,
  o envio de e-mail próprio (SMTP) e captcha (etapa 8).
