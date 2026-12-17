# Sincronizador do CareClock: contrato

Etapa 3 da [Fase 7](FASE-7.md). Complementa o [contrato do servidor](SERVIDOR.md). Tipos em `src/sync/types.ts`, tabelas em `src/db/schema.ts`.

## Ideia

O banco do celular é a fonte das telas. Para cada paciente sincronizado (`sync_patients`):

1. Toda mudança local grava a linha **e** a operação correspondente na `outbox`, na mesma transação.
2. Um ciclo envia a fila **em ordem** e depois recebe as novidades a partir de `cursor`.
3. **Uma página recebida só é aplicada se a fila daquele paciente estiver vazia**, conferido na mesma transação. Se algo entrou na fila durante a espera,
   a página é descartada e o ciclo volta a enviar. Assim o servidor sempre vence e não existe mescla.
4. `version` nula = linha que o servidor nunca confirmou. Ao terminar de receber (`done`) com a fila vazia, linhas com `version` nula são sobras de
   operações recusadas e são apagadas.
5. Qualquer resposta diferente de sucesso simples zera o `cursor`: tudo daquele paciente é recebido de novo, por cima do que há.

Paciente sem linha em `sync_patients` é só deste aparelho: nada vai para a fila. O app funciona igual sem conta.

## Gravação local (`src/sync/outbox.ts` e repositórios)

- `enqueue(tx, patientUid, operation)`: só grava se o paciente está em `sync_patients`. Os repositórios chamam sempre, sem saber se há conta.
- **Remédio:** criar envia todos os campos; alterar envia **só os campos que mudaram** (não apaga a mudança de outro aparelho em outro campo). Estoque nunca vai em `save_medication`.
- **Estoque:** `COUNT` e `PURCHASE` viram `add_stock_movement` com o mesmo `uid` e `clock` do movimento local. `DOSE` vai dentro de `record_dose`.
- **Registrar dose:** `record_dose` com o `uid` do registro e, se TAKEN, `stock_uid`/`stock_clock` do movimento. `p_offline` fica ausente.
- **Corrigir dose já registrada** = desfazer e registrar de novo, com `uid` novo, numa só transação, também para paciente local. A quantidade de uma dose que já era TAKEN é mantida.
  TAKEN → TAKEN (só a hora mudou): o novo desconto reusa o `stock_clock` do original e a operação leva sempre `p_offline: true`. Assim o desconto fica
  no mesmo momento da devolução; senão o servidor poderia usar a hora dele e descontar de novo de uma contagem feita depois, até por outro celular.
- **Desfazer dose:** o estorno entra em `stock_clock - 1` (o par se anula, sem criar comprimido nem mexer em contagem posterior). Registro antigo sem `stock_clock` e TAKEN: em paciente local, estorno "agora"; em paciente sincronizado, nenhum estorno, porque o servidor não conhece o desconto.
  Se o `record_dose` daquele `uid` ainda está na fila com `attempts = 0`, sai da fila e nada é enviado. Senão, entra `undo_dose` com o `uid` do estorno.
- **Excluir paciente:** apaga localmente, retira da fila as outras operações dele e enfileira `delete_patient` (principal) ou `leave_patient` (convidado).
  `sync_patients` fica até a confirmação, para o paciente não ser baixado de volta. Se `create_patient` ainda não foi tentado, esvazia a fila e remove `sync_patients`.
- Textos acima do limite do servidor são recusados na hora, com erro em português, quando o paciente é sincronizado.

### Primeira carga (`src/sync/share.ts`)

`startSync(db, profileId, displayName, deviceTimeZone)`, numa transação: fixa o fuso do paciente se for nulo, cria `sync_patients` (PRINCIPAL, sem `memberUid`) e enfileira tudo o que existe:
`create_patient`, remédios, receitas, movimentos `COUNT`/`PURCHASE` e doses (estas com `p_offline: true`). Dose TAKEN com `stock_uid` leva movimento e relógio; sem ele, `p_movement_id` nulo.
Movimentos `DOSE` soltos não sobem. Se a soma do que sobe diferir do estoque atual, entra um `COUNT` com o valor atual. Chamar de novo num paciente já sincronizado não faz nada.
Tudo é validado antes: um dado que o servidor recusaria gera erro com o nome do remédio, e nada é enviado. Fuso `GMT` vira `UTC`.

## Ciclo (`src/sync/engine.ts`)

`createSyncEngine({ db, transport, photos, now? }).sync() → Promise<SyncOutcome>`, com `{ status: 'ok' | 'offline' | 'signed_out' | 'partial' | 'error', error? }`.
Nunca lança: um erro inesperado vira `error`, e o encadeamento de ciclos nunca fica rejeitado. Chamadas simultâneas não rodam dois ciclos ao mesmo tempo; um pedido feito durante um ciclo garante outro ciclo depois dele.

1. `myPatients()`.
   - Paciente do servidor desconhecido aqui: cria `sync_patients` com `cursor` 0. O perfil nasce na primeira página (`isOwner` falso), ou reaproveita o de mesmo `uid`.
   - Paciente local **já confirmado antes da consulta** (`memberUid` não nulo) que não está na lista: o acesso acabou. Apaga o perfil e tudo dele, a fila e `sync_patients`; registra `access_lost` (com o nome e quantas operações não foram enviadas).
     Se havia `delete_patient`/`leave_patient` na fila, é o resultado esperado: sem evento. Perfil `isOwner` nunca é apagado: vira local, com `uid` novos (nos remédios, receitas, doses e movimentos também) e `version` nula.
   - `role` e `memberUid` são atualizados.
2. Por paciente: enviar até esvaziar, depois receber até `done`. Falha de rede ou de login encerra o ciclo; erro do servidor em um paciente não impede os outros (`partial`).
   Com fila vazia, nenhuma linha de `version` nula, `cursor` > 0 e igual à `version` da lista, não recebe nada.
3. Fotos pendentes são baixadas por último; falha numa foto não falha o ciclo e é tentada no próximo.
   Arquivos de receitas que saíram do banco durante o ciclo são apagados.

### Enviar

- Lotes de até 100 operações **de um só paciente**, em ordem de `id`. `create_patient` vai sozinho, porque as fotos dependem dele. `attempts` é gravado **antes** do envio.
- `p_offline` ausente vira falso só se `attempts` era 0 e a operação tem menos de 30 s; senão, verdadeiro.
- `p_clock` e `p_recorded_at` são corrigidos por `clockOffset()` quando o desvio passa de 3 s. O desvio usado só muda se o novo diferir do anterior em mais de 3 s, para não trocar a ordem entre lotes.
  Um `p_clock` que já veio do servidor não é corrigido.
- Antes de `add_prescription` com foto, o arquivo é enviado. Arquivo perdido ou recusado: a receita segue sem foto (`p_photo_path` nulo)
  e entra o evento `photo_not_sent` (`{ prescription, medication }`).
- Lote recusado inteiro (`ServerError` na chamada `push`): reenvia as operações uma a uma; a recusada vira `{error}` (evento `rejected`)
  e sai da fila, as outras seguem. A fila nunca trava por uma operação estragada.
- Cada resposta remove a operação da fila, na mesma transação dos efeitos:

| Resposta | Efeito |
|---|---|
| `ok`, `already_resolved` | nada; `create_patient` grava `member_id` |
| `already_recorded` | evento `already_recorded` com a operação e a resposta; `cursor` = 0 |
| `conflict` | evento `conflict`; `cursor` = 0 |
| `conflict_open`, `deleted`, e `not_found` em `undo_dose`, `delete_*`, `leave_patient` | `cursor` = 0, sem evento |
| `{error}` qualquer outro | evento `rejected` com a operação e o código; `cursor` = 0 |
| `create_patient` recusado | evento `rejected`; a fila do paciente é esvaziada, `sync_patients` removido e o paciente volta a ser local. Nenhum dado se perde. Com `not_found` (id já gasto), ganha `uid` novos |
| `delete_patient`/`leave_patient` com `ok` ou `not_found` | remove `sync_patients` |

### Receber (`src/sync/apply.ts`)

Cada página é uma transação: confere a fila, aplica, grava `cursor = next`. Interromper entre páginas não perde nem repete trabalho.

- Dose que chega com outro autor (`recorded_by` diferente do `recordedByMember` local; nulo = este aparelho) perde o `recordedByProfileId`:
  deixa de aparecer como "por você".
- Linhas casam por `uid`. Valores do servidor substituem os locais, e `version` é gravada. Campos que só existem aqui (`isOwner`, `photoUri`) são mantidos.
- Dose: antes de gravar, apaga outra linha local do mesmo remédio com o mesmo `dose_key` **ou** o mesmo `scheduled_at` e `uid` diferente (já está morta no servidor). O adiamento local da dose registrada sai.
- `tombstones` apagam a linha pelo `uid`; desconhecida = ignorar. Repetir páginas antigas dá o mesmo resultado.
- Mudança de fuso do paciente vale também para os remédios dele.
- O estoque de cada remédio tocado é recalculado no fim da página.
- Uma página traz todos os `members` e `medications` com versão maior que `p_after` (sem o teto de `next`), para uma dose nunca chegar antes do remédio dela.

## Avisos (`sync_events`)

`kind`: `rejected`, `already_recorded`, `conflict`, `access_lost` (sincronizador), `photo_not_sent` (envio de foto) e
`not_started` (serviço da conta: `{ name, reason: 'self_exists' | 'invalid_data', detail? }`). A coluna é texto: os dois últimos
não precisam de migration, mas o tipo `SyncEventKind` em `src/db/schema.ts` ainda não os lista (o código usa `SyncNoticeKind`,
em `src/sync/types.ts`). A tela Atenção mostra todos; dispensar apaga a linha (`src/sync/events.ts`).

## Garantias a provar

1. **Convergência:** com qualquer ordem de ciclos, quedas antes ou depois de o servidor gravar, e reenvios, quando todos terminam um ciclo `ok` sem mudanças novas,
   os aparelhos têm os mesmos pacientes, remédios, receitas, doses, conflitos, movimentos e estoque, iguais aos do servidor.
2. **Nada some em silêncio:** todo registro de dose feito num aparelho termina em `dose_records`, em `dose_conflicts`, num evento, ou foi desfeito por alguém.
3. Nenhuma dose é descontada duas vezes do estoque.
4. Nada de um paciente só local vai para o servidor.
5. Quem perde o acesso perde os dados no ciclo seguinte.

## Fora desta etapa

Login e gatilhos (etapa 4: abrir o app, voltar a internet, aviso em tempo real), telas (etapa 5). Viagens não têm tabela no servidor: decidir na etapa 4, com a recuperação num celular novo.
