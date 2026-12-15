# Conta e consentimento (Fase 7, etapa 4)

> Contrato da etapa 4. Decidido em 15/12/2026: viagens ficam só no celular; **sair sempre apaga os dados do celular**;
> só código por e-mail agora (Apple na etapa 6, com a conta Apple Developer). Servidor: [SERVIDOR.md](SERVIDOR.md);
> sincronizador: [SINCRONIZADOR.md](SINCRONIZADOR.md).

## Para quem usa

- Sem conta, nada muda. Ajustes mostra "Entrar ou criar conta" (tela 38).
- Entrar: e-mail → código de 6 dígitos, válido por 10 min. Não há senha. Conta nova e conta existente usam o mesmo caminho.
- Num celular novo, a tela de boas-vindas tem "Já tenho conta": depois do consentimento de sempre, entra e baixa tudo.
- Sair apaga deste celular todos os pacientes, remédios, doses, receitas, fotos, viagens e lembretes. Na conta, nada muda.
  Se algo ainda não foi enviado, o app avisa quantas alterações serão perdidas antes de confirmar.

## Regras

### 1. Consentimento para o servidor

- Antes do primeiro envio de dados da própria pessoa, ela marca: "Entendo que os dados de saúde meus e de quem eu cadastrar
  ficarão guardados no servidor do CareClock para sincronizar entre celulares e cuidadores."
- O servidor guarda o aceite: `record_consent(p_version text) → {status:'ok'}`, versão atual `conta-2026-12`.
  Repetir não faz nada. `create_patient` sem aceite de qualquer versão: `{error:'consent_required'}`.
- Quem só baixa dados (celular novo de conta que já aceitou) não vê de novo. Convidados aceitam o texto do convite (etapa 5).

### 2. Quem é "eu" num celular novo

- `create_patient` ganha `p_is_self boolean default false`. Só o perfil titular (`isOwner`) é enviado com `true`.
- Cada conta tem no máximo um paciente `is_self` ativo: um segundo dá `{error:'invalid'}`.
- `my_patients()` passa a devolver também `is_self`. Não aparece em `pull_changes`: é da conta, não do paciente.
  Fica numa tabela privada, porque os cuidadores leem `members` inteiro. A marca some quando a pessoa sai, é removida,
  passa o papel de principal ou o paciente é excluído, e não volta sozinha.
- Ao baixar um paciente `is_self`, o perfil local nasce com `isOwner` verdadeiro.

### 3. Ao entrar

`verifyCode` faz o login, mas **nada sincroniza** até a tela confirmar o plano. Cancelar sai sem tocar em dado nenhum.

| Celular | Conta | Plano | O que acontece ao confirmar |
|---|---|---|---|
| Sem dados | Qualquer | `download` | Baixa tudo; onboarding termina se veio um paciente `is_self`. Conta vazia pede o aceite, porque o que for cadastrado depois sobe |
| Com dados | Sem paciente `is_self` | `upload` | Aceite (se faltar), `startSync` de todos os perfis locais, depois baixa o que já havia na conta |
| Com dados | Com paciente `is_self` | `replace` | Apaga os dados deste celular e baixa os da conta. Nada se junta: evitaria dois "eu" |
| Com dados de **outra** conta | Qualquer | `replace` | Idem, com o e-mail da conta anterior na mensagem |

- "Com dados" = há algum perfil local. "De outra conta" = a última conta deste celular (tabela `account`) é outra.
- O plano traz as contagens para a tela: perfis e remédios locais, pacientes da conta.
- Mesma conta depois de a sessão vencer: plano `upload` sem aceite, que só continua de onde parou (nada é apagado nem reenviado).
- `replace` mantém as preferências do aparelho (consentimento LGPD, tolerância); sair apaga também elas.

### 4. Com a conta aberta

- Todo perfil criado neste celular passa a sincronizar na hora (`startSync`), o titular com `p_is_self`.
- Gatilhos do ciclo, nunca dois ao mesmo tempo (um pedido durante o ciclo marca "de novo" e roda um só depois):
  abrir o app e voltar ao primeiro plano; 2 s depois de uma gravação local que entrou na fila; aviso em tempo real
  (`patient:<id>`, evento `changed`) com versão maior que o `cursor`; a cada 5 min com o app aberto.
- Sem rede: tenta de novo em 15 s, 30 s, 1 min, 2 min e depois a cada 5 min; qualquer outro gatilho tenta na hora.
- Sessão vencida (o servidor recusa e a renovação falha): ciclo para, Ajustes mostra "Entre de novo". **Não apaga nada.**
  Entrar de novo com a mesma conta continua de onde parou; com outra, vale o plano `replace`.

### 5. Ao sair

1. `prepareSignOut()` tenta um ciclo e devolve `{unsent}` (operações na fila depois dele).
2. A tela confirma; com `unsent > 0`, diz quantas alterações serão perdidas.
3. `signOut()`: cancela os lembretes agendados, apaga as fotos de receitas, esvazia todas as tabelas do banco local
   (menos `__drizzle_migrations`), avisa o servidor (sem esperar resposta) e apaga a sessão. O app volta às boas-vindas.

### 6. Sessão e chaves

- Endereço e chave pública vêm de `EXPO_PUBLIC_SUPABASE_URL` e `EXPO_PUBLIC_SUPABASE_KEY` (`.env.local`, fora do git).
  Sem eles, Ajustes não mostra a conta.
- A sessão fica no chaveiro do aparelho (`expo-secure-store`, só este aparelho, depois do primeiro desbloqueio): não vai para o backup.
- Fora do app nada sai com dado de saúde: e-mail, avisos e registros técnicos só levam códigos.

## Interface do app (`src/account`)

```ts
type SyncStatus = { state: 'idle' | 'syncing' | 'offline' | 'error' | 'signed_out'; pending: number; lastSyncedAt: number | null };
type AccountState =
  | { status: 'unavailable' }                  // sem .env
  | { status: 'signed_out' }
  | { status: 'confirming'; email: string; plan: LoginPlan } // código aceito, plano não confirmado
  | { status: 'signed_in'; email: string; sync: SyncStatus };

type LoginPlan =
  | { kind: 'download'; accountPatients: number }
  | { kind: 'upload'; needsConsent: boolean; localProfiles: number; localMedications: number; accountPatients: number }
  | { kind: 'replace'; previousEmail: string | null; localProfiles: number; localMedications: number; accountPatients: number };

useAccount(): AccountState
sendCode(email: string): Promise<void>
verifyCode(email: string, code: string): Promise<LoginPlan>
confirmLogin(options: { consent: boolean }): Promise<void> // consent obrigatório se plan.needsConsent
cancelLogin(): Promise<void>
syncNow(): void
prepareSignOut(): Promise<{ unsent: number }>
signOut(): Promise<void>
```

Erros: `AccountError` com `code` em `invalid_email`, `wrong_code`, `expired_code`, `too_many_attempts`, `offline`, `consent_required`, `unknown`.
A tela traduz cada código; a mensagem técnica nunca aparece.

## Telas

- **Ajustes:** sem conta, linha "Entrar ou criar conta" com a frase da tela 38. Com conta: e-mail, situação ("Tudo enviado",
  "3 alterações esperando internet", "Entre de novo"), "Sincronizar agora" e "Sair da conta". "Onde ficam os dados" muda conforme a conta.
- **Conta (tela 38):** e-mail → código (reenviar depois de 60 s) → confirmação do plano (com o aceite do item 1 quando faltar).
  Sem botões de Apple e Google por enquanto.
- **Boas-vindas:** depois do consentimento atual, "Já tenho conta" leva à tela da conta.
- **Sair:** folha de confirmação com o que será apagado e, se houver, quantas alterações não foram enviadas.

## Fica para depois

- Login com Apple, módulo que tira banco e fotos do backup do iCloud e testes em aparelho: etapa 6 (app próprio, sem Expo Go).
- Apagar a conta e exportar: etapa 7. Convites e telas de conflito: etapa 5.
