# Fase 7: conta, cuidado compartilhado e privacidade

> Status: **aprovado em 12/12/2026**, com as seis recomendações. Etapas 1 e 2 concluídas em 12/12/2026, etapa 3 em 14/12/2026 e etapa 4 em 15/12/2026; próxima: etapa 5.
> Cobre US-32 a US-41 e RF-04, RF-27 a RF-31, RF-34 do [PRD](../.claude/prds/careclock.prd.md). Telas 31 e 37 a 43 do mockup.

## O que muda para quem usa

- Sem conta, o app continua igual e funciona sem internet. A conta só é pedida para compartilhar ou trocar de celular.
- João convida Carla para cuidar da Maria. Carla vê só a Maria, recebe os lembretes e registra doses.
- Se Carla já deu a dose, o celular do João mostra "Carla já deu às 22:03" em vez de registrar de novo.

## Decisões que são suas

Cada uma tem uma recomendação. O plano abaixo supõe que você aceita todas.

| # | Decisão | Recomendação | Por quê |
|---|---|---|---|
| D1 | Servidor | **Supabase, em São Paulo** | Tem login, banco, fotos e tempo real num serviço só. É Postgres, então dá para migrar depois |
| D2 | Formas de entrar | **Código por e-mail e Apple** agora; Google depois | Menos trabalho e nenhuma senha para guardar. Com Google, a Apple exige oferecer também um login com mais privacidade, como o dela |
| D3 | O que o convidado pode fazer | **Registrar doses, compras e receitas.** Remédio, dose e horário só o cuidador principal muda | Evita que duas pessoas alterem o tratamento ao mesmo tempo |
| D4 | Quem convida, remove e apaga | **Só o cuidador principal**, um por paciente, com opção de passar o papel | Responde à pergunta em aberto do PRD sobre o "dono" do paciente |
| D5 | Duas pessoas registram a mesma dose sem internet | **O app nunca decide sozinho.** Pergunta se a dose foi dada uma ou duas vezes | A tela 43 só prevê "uma vez", mas duas doses reais são o caso mais perigoso e precisam ficar registradas |
| D6 | Viagens | **Só na sua conta**, sem compartilhar | Uma viagem mistura vários pacientes; compartilhar mostraria pessoas que o convidado não pode ver |

## Como funciona por dentro

O banco do celular continua sendo a fonte das telas. Um sincronizador troca as mudanças com o servidor em segundo plano.

1. Cada ação grava no celular e entra numa **fila de envio**, na mesma transação.
2. Com internet, a fila sobe. Cada item tem um identificador único, então reenviar não duplica.
3. O servidor numera as mudanças **por paciente**. O celular pede "tudo da Maria depois da 41".
4. O servidor avisa os outros celulares que "algo mudou na Maria", sem nenhum dado de saúde no aviso. Eles buscam a novidade.

**Registro de dose:** passa por uma função do servidor que aceita só o primeiro registro de cada dose (paciente, remédio e horário).
O segundo recebe de volta quem registrou e quando.

**Alternativa descartada:** PowerSync, um sincronizador pronto. Custa a partir de US$ 49/mês além do Supabase e seria mais uma
empresa tratando dados de saúde. A regra de conflito de dose teria de ser escrita do mesmo jeito.

### O que precisa mudar no que já existe

| Hoje | Problema ao compartilhar | Mudança |
|---|---|---|
| Ids numéricos (1, 2, 3…) | Dois celulares criam o mesmo id | Cada linha ganha também um id universal; os numéricos continuam valendo no celular |
| Horário da dose no fuso do aparelho | Cuidador em Manaus e paciente em São Paulo gerariam doses diferentes para o mesmo "20:00", e a trava contra dose dupla falharia | Cada paciente tem um fuso, e a dose é identificada pelo horário local dele |
| Estoque é um número só | Duas mudanças ao mesmo tempo: a última apaga a outra | Estoque vira soma de movimentos (compra, dose, correção) |
| "Lembrar em 10 min" ocupa o registro da dose | O adiamento de um bloquearia o registro do outro | Adiar vale só naquele celular |
| Apagar some com a linha | O outro celular não fica sabendo | Marca de exclusão sincronizada, com limpeza posterior |
| Foto da receita no formato original (2,8 MB no teste) | Envio lento e, às vezes, com a localização embutida | Reduzir, converter para JPEG e retirar a localização |
| Excluir remédio deixa a foto no aparelho | Contraria a promessa de apagar | Apagar o arquivo junto |

### Como ficou a etapa 1

- **Dose:** `doseKey` é o horário de parede do paciente; no esquema "a cada X horas", o instante em UTC ([dose-identity.ts](../src/domain/dose-identity.ts)).
- **Fuso:** `profiles.time_zone` vazio segue o aparelho, como antes. O compartilhamento (etapa 5) é que fixa o fuso, com `setTimeZone`.
  As telas ainda mostram a hora do aparelho; na etapa 5, decidir como avisar quando os fusos forem diferentes.
- **Estoque:** soma de `stock_movements` ([stock-ledger.ts](../src/domain/stock-ledger.ts)). `stock_quantity` é só uma cópia para leitura rápida.
- **Exclusões:** a tabela `deletions` guarda só o identificador. A limpeza das marcas antigas fica com o sincronizador (etapa 3).
- **Atualização do banco:** uma cópia é feita antes e apagada na abertura seguinte.

### Como ficou a etapa 2

Servidor local, só com dados fictícios. Contrato em [SERVIDOR.md](SERVIDOR.md), comandos em [supabase/README.md](../supabase/README.md).

- **Testes:** 316 chamadas e cenários. Foram escritos por dois agentes a partir do contrato, sem ver o SQL; um terceiro só tentou quebrar a segurança.
- **Resultado:** Carla não leu nem alterou nada além da Maria. Os defeitos achados pelos agentes foram corrigidos e viraram teste.
- **Para a etapa 5 (app):** corrigir o relógio do aparelho pela hora do servidor antes de enviar; avisar quando duas doses dadas estiverem muito próximas
  (horário alterado com um celular sem internet); tratar duas doses no mesmo instante como a mesma, mesmo que o fuso tenha mudado;
  conferir `my_patients` quando a resposta de um convite se perder.
- **Para a etapa 7:** apagar de fato os arquivos de `private.photos_to_delete`.
- **Ainda não verificado:** o servidor hospedado. Ao criá-lo, rodar os mesmos ataques lá, em especial a recusa de contagem estimada e de links de foto.

### Como ficou a etapa 3

Regras em [SINCRONIZADOR.md](SINCRONIZADOR.md), código em `src/sync`. Ainda não está ligado ao app: sem conta, nada vai para a fila.

- **Provas:** celulares simulados, com o código real do app, contra o servidor local: 58 cenários e roteiros aleatórios com quedas, reenvios e relógios errados.
  `npm run test:sync` roda tudo, com o servidor ligado.
- **Também mudou no app:** corrigir uma dose agora é desfazer e registrar de novo; o estorno entra no momento do desconto original.
- **Para a etapa 4:** gatilhos do sincronizador (abrir o app, voltar a internet, tempo real); onde guardar viagens e saber qual paciente é o próprio titular ao trocar de celular;
  entrar com outra conta no mesmo aparelho apagaria os pacientes da conta anterior, então precisa de confirmação; testar envio e leitura de foto num aparelho (só a lógica foi testada).
- **Para a etapa 5:** telas para `sync_events`, inclusive "também dei" depois de `already_recorded`; função do app para resolver conflito;
  avisar quando desfazer esbarra em conflito aberto ou quando compra ou receita era de um remédio já excluído;
  bloquear na tela o que a convidada não pode fazer; mostrar o autor por `recorded_by_member`.
- **Limite conhecido:** com o relógio de um celular errado, ações feitas em dois aparelhos com cerca de 1 s de diferença podem trocar de ordem no estoque.

### Como ficou a etapa 4

Regras em [CONTA.md](CONTA.md), código em `src/account`. Decidido: viagens ficam só no celular, sair apaga os dados do celular, só código por e-mail.

- **Provas:** no simulador, com o servidor local, entrar enviou tudo; sair esvaziou o banco do celular; entrar de novo pelas boas-vindas trouxe
  titular, dependente, remédio e histórico. Celulares simulados cobrem os planos de entrada, inclusive um celular com dados próprios entrando na conta.
- **Login:** `@supabase/supabase-js` só para entrar, renovar a sessão e o aviso em tempo real; os dados de saúde seguem pelo transporte da etapa 3.
  Sessão no chaveiro do aparelho, fora do backup.
- **Para a etapa 5:** o "eu" excluído no servidor volta a ser local e não sobe de novo sozinho; dois celulares com dados diferentes entrando na mesma
  conta ao mesmo tempo: o segundo titular vira local, com evento `rejected` (mostrar na tela).
- **Para a etapa 6:** login com Apple; módulo que tira banco e fotos do backup do iCloud; conferir o código chegando pelo preenchimento automático.
- **Para a etapa 7:** o limite de tentativas do código é por endereço IP; na publicação, apertar e avaliar captcha.

## Etapas

As etapas 1 a 5 rodam num servidor de testes **neste Mac**, com dados fictícios: sem conta paga e sem dado real na internet.

| # | Etapa | Pronto quando | Tamanho |
|---|---|---|---|
| 1 ✅ | **Preparar o banco do celular** (tabela acima) | Dados atuais migram sem perda; testes passam com paciente e aparelho em fusos diferentes | Médio |
| 2 ✅ | **Servidor:** tabelas, permissões, registro de dose, convites | Testes provam que Carla não lê nem altera nada além da Maria, nem por chamada direta | Grande |
| 3 ✅ | **Sincronizador:** fila, envio, recebimento, primeira carga | Dois celulares simulados chegam ao mesmo resultado em qualquer ordem, com quedas e reenvios | Grande |
| 4 ✅ | **Conta e consentimento** (tela 38) | Entrar, sair e recuperar os dados num celular novo | Médio |
| 5 | **Cuidadores e conflitos** (telas 31 e 39 a 43) | Convidar, aceitar, remover e resolver conflito entre dois simuladores | Grande |
| 6 | **Avisos entre celulares** | Dose dada em um cancela o lembrete no outro, medido em aparelhos reais | Médio |
| 7 | **Privacidade** (tela 37): exportar, apagar conta, política | Nada resta no servidor após a exclusão, incluindo fotos | Médio |
| 8 | **Servidor em São Paulo e piloto** | Revisões externas concluídas; 5 a 8 cuidadores usando | Depende de terceiros |

**Trabalho em paralelo:** a etapa 1 vem primeiro e sozinha, porque mexe na base de tudo. Depois, 2 e as telas de 4 e 5 podem ter um agente cada.
A etapa 3 depende da 2. Ao fim das etapas 2, 5 e 7, um agente separado só tenta quebrar a segurança.

## Limites que precisam ficar claros

- **O lembrete do outro celular pode tocar mesmo com a dose já dada** (US-36). Com o app fechado, Apple e Google não garantem a entrega do
  aviso silencioso, e sem internet ele nem chega. Por isso, ao tocar no lembrete, o app consulta o servidor antes de aceitar o registro
  e, sem conexão, avisa que não conseguiu conferir.
- **Remover um cuidador vale na hora no servidor.** Se o celular dele estiver sem internet, a cópia local só é apagada quando reconectar.
- **Sem internet, dose dupla não pode ser impedida**, só detectada depois. A tela Hoje mostra que há registros aguardando envio.

## Segurança e privacidade

- Permissão conferida no servidor, linha por linha. O app só leva a chave pública.
- Convite de uso único, válido por 48 horas e com limite de tentativas. O servidor guarda só o código embaralhado.
- Autor e horário em toda mudança (RNF-11). Avisos e registros técnicos sem nome de remédio ou de paciente.
- **Novo consentimento antes do primeiro envio.** O texto atual promete que os dados "ficam neste celular".
- Se o cuidador principal apagar a conta, ele escolhe entre passar o paciente a outro cuidador ou apagar tudo.

## O que depende de você ou de terceiros

| Item | Quando | Observação |
|---|---|---|
| Conta Supabase | Etapa 8 | US$ 25/mês no plano Pro. O gratuito é pausado após 1 semana sem uso |
| Conta Apple Developer | Etapa 6 | Necessária para login Apple, avisos entre celulares e TestFlight. Cerca de US$ 99/ano, a confirmar |
| Aparelho Android e segundo iPhone | Etapa 6 | O simulador não prova entrega com o app fechado |
| Serviço de envio de e-mail e domínio | Etapa 8 | O envio embutido do Supabase só permite 2 e-mails por hora |
| **Advogado (LGPD)** | Antes da etapa 8 | Base legal, política, papéis, transferência internacional, consentimento de paciente adulto e dados de crianças |
| **CNPJ** | Antes de publicar | A Apple pede que apps de saúde sejam enviados por empresa, não por pessoa física (regra 5.1.1 ix). Confirmar se vale para o CareClock |
| Consulta ANVISA e farmacêutico | Antes do piloto | Já previstos no PRD |

**Backup do aparelho (conferido na etapa 1):** a Apple proíbe guardar dados pessoais de saúde no iCloud (regra 5.1.3 ii). O banco e as fotos ficam na
pasta Documentos, que **entra** no backup do iCloud. O Expo não oferece opção para excluí-los; é preciso um pequeno módulo nativo, que não roda no Expo Go.
Recomendação: fazer na etapa 4, quando a conta já permite recuperar os dados num celular novo. Antes disso, quem trocasse de aparelho perderia tudo.
Tem de estar resolvido antes de publicar.

## Principais riscos

| Risco | Como reduzir |
|---|---|
| Um erro de permissão expõe dados de saúde | Testes de acesso negado para cada tabela e para as fotos; revisão de segurança dedicada |
| Migração perde dados de quem já usa | Cópia do banco antes de migrar; teste com banco real da versão atual |
| Sincronização própria ter defeitos raros | Testes com ordens e quedas aleatórias; botão para baixar tudo de novo do servidor |
| Revisão jurídica atrasar | Começar a conversa já na etapa 1; as etapas 1 a 5 não dependem dela |

## Fora desta fase

Login com Google, aviso a todos quando a dose atrasa (US-38), cuidador profissional e versão web.

## Fontes consultadas em 12/12/2026

[Supabase: preços](https://supabase.com/pricing) ·
[regiões](https://supabase.com/docs/guides/platform/regions) ·
[limites de e-mail](https://supabase.com/docs/guides/auth/rate-limits) ·
[avisos em tempo real](https://supabase.com/docs/guides/realtime/broadcast) ·
[Expo com Supabase](https://docs.expo.dev/guides/using-supabase) ·
[Expo: avisos em segundo plano](https://docs.expo.dev/push-notifications/what-you-need-to-know) ·
[PowerSync: preços](https://www.powersync.com/pricing) ·
[regras da App Store](https://developer.apple.com/app-store/review/guidelines/) ·
[ANPD: transferência internacional](https://www.gov.br/anpd/pt-br/assuntos/assuntos-internacionais/transferencia-internacional-de-dados)
