# CareClock — Plano e decisões

## Decisões
- **Stack:** Expo (SDK 58) + TypeScript + Expo Router · SQLite local (`expo-sqlite`) + Drizzle ORM · Jest.
- **Terminologia** (`src/domain/types.ts`):
  - `TreatmentType`: `CONTINUOUS` (uso contínuo) | `TEMPORARY` (tratamento temporário).
  - `PrescriptionType`: `ISENTO` | `SIMPLES` | `CONTROLE_ESPECIAL` (Portaria 344/98) | `ANTIMICROBIANO` (RDC 471/2021).
- **Alerta de renovação:** baseado **apenas na validade da receita** (`emissão + validade − antecedência`).
  Estoque baixo é um alerta **separado** (`stockForecast`).
- Validades sugeridas por tipo são editáveis e **precisam ser validadas com farmacêutico** antes do lançamento
  (`DEFAULT_VALIDITY_DAYS` em `src/domain/prescription.ts`).
- Tratamento temporário termina em `startsAt + durationDays` (exclusivo) — ex.: 8/8h por 7 dias = 21 doses.
- Viagem: dias da partida à volta (inclusive) + margem (padrão 2 dias); projeta o estoque até a partida.

## Fases
> ⚠️ Substituído pelos **Delivery Milestones** do PRD (`.claude/prds/careclock.prd.md`), que inclui
> o cuidado compartilhado entre cuidadores no MVP. Tabela mantida como histórico.

| # | Fase | Status |
|---|------|--------|
| 1 | Fundação (Expo, SQLite/Drizzle, repositórios) | ✅ |
| 2 | Motor de regras (TDD) | ✅ |
| 3 | Cadastro de perfis (titular + dependentes) e medicamentos | ✅ (catálogo de amostra; leitor de código não testado em aparelho) |
| 4 | Lembretes (notificações locais) e registro de doses | ✅ |
| 5 | Renovação de receita e estoque baixo (alertas) | ✅ |
| 6 | Modo viagem (UI) | ✅ |
| 7 | Conta, sync (Supabase) e LGPD | ⏳ plano proposto em [FASE-7.md](FASE-7.md) |

## Estrutura
```
src/domain/        regras puras (schedule, stock, prescription, travel, dates) + testes
src/db/            schema Drizzle, mappers, repositórios, client (expo-sqlite), DatabaseGate
src/app/           telas (Expo Router): (tabs) Hoje/Remédios/Família, cadastro/ em 3 passos, remedio/, dependente/
src/catalog/       catálogo de AMOSTRA (códigos de barras fictícios) até definir a fonte oficial CMED/ANVISA
src/data/          hooks de consulta ao vivo, rascunho do cadastro e gravação atômica
src/ui/            componentes compartilhados (primitives, cartões, formulários)
drizzle/           migrations geradas (`npm run db:generate` após alterar o schema)
```

## Comandos
```bash
npm test               # testes (domínio + repositórios em SQLite real via sql.js)
npm run test:coverage  # cobertura (mínimo 90% em src/domain)
npm run typecheck
npm run db:generate    # nova migration após mudar src/db/schema.ts
```
