import { asc, eq, isNull } from 'drizzle-orm';

import { doseConflicts, medications, profiles } from '@/db/schema';

import { expectConverged, expectNothingLost, expectUndosDelivered, settle } from './checks';
import type { Fault, Method } from './faulty-transport';
import type { Phone } from './phone';
import { cleanUp, createAccounts, doseAt, sharedPatient, type Accounts } from './world';

/**
 * Uso aleatório com semente: 3 celulares de 2 contas fazem de tudo, com a rede caindo, e no fim têm de ficar iguais.
 *   SYNC_RUNS   quantas sementes (padrão 8)      SYNC_STEPS  passos por semente (padrão 90)
 *   SYNC_SEED   roda só esta semente             SYNC_SHRINK=1  ao falhar, procura o menor roteiro que ainda falha
 */
const RUNS = Number(process.env.SYNC_RUNS ?? 8);
const STEPS = Number(process.env.SYNC_STEPS ?? 90);
const SEEDS = process.env.SYNC_SEED ? [Number(process.env.SYNC_SEED)] : Array.from({ length: RUNS }, (_, i) => i + 1);
const SHRINK = process.env.SYNC_SHRINK === '1';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Kind =
  | 'sync' | 'take' | 'skip' | 'undo' | 'buy' | 'count' | 'editMed' | 'addMed' | 'removeMed' | 'addRx'
  | 'resolve' | 'editPatient' | 'zone' | 'wait' | 'clock';

/** Frequência de cada ação. As raras existem, mas não podem dominar (excluir todo remédio deixaria o resto sem assunto). */
const WEIGHTS: [Kind, number][] = [
  ['sync', 30], ['take', 22], ['skip', 6], ['undo', 12], ['buy', 5], ['count', 5], ['editMed', 6], ['addMed', 2], ['removeMed', 1],
  ['addRx', 2], ['resolve', 8], ['editPatient', 2], ['zone', 0.5], ['wait', 5], ['clock', 1],
];
const TOTAL = WEIGHTS.reduce((sum, [, w]) => sum + w, 0);

/** Um passo carrega os próprios sorteios: tirar outros do roteiro não muda o que ele faz. */
interface Step {
  who: number;
  kind: Kind;
  r: number[];
}

function makeScript(seed: number): Step[] {
  const random = mulberry32(seed);
  return Array.from({ length: STEPS }, () => {
    let at = random() * TOTAL;
    const kind = WEIGHTS.find(([, w]) => (at -= w) < 0)?.[0] ?? 'sync';
    return { who: Math.floor(random() * 3), kind, r: Array.from({ length: 8 }, random) };
  });
}

const pick = <T>(list: readonly T[], r: number): T => list[Math.floor(r * list.length)];
/** Poucos horários, para as pessoas se encontrarem na mesma dose. */
const SLOTS = [doseAt(3, 8), doseAt(3, 20), doseAt(2, 8), doseAt(2, 20), doseAt(1, 8), doseAt(1, 20)];
const ZONES = ['America/Sao_Paulo', 'America/Manaus'];

function act(phone: Phone, patient: string, kind: Kind, r: number[]): string {
  const row = phone.db.select().from(profiles).where(eq(profiles.uid, patient)).get();
  if (!row) return 'sem paciente';
  const meds = phone.db.select().from(medications).where(eq(medications.profileId, row.id)).orderBy(asc(medications.name), asc(medications.id)).all();
  const principal = phone.account.name === 'Ana';
  // A convidada às vezes tenta o que não pode: precisa voltar tudo ao normal sozinho.
  if (['count', 'editMed', 'addMed', 'removeMed', 'editPatient', 'zone'].includes(kind) && !principal && r[7] > 0.25) return 'não se aplica';
  if (kind === 'editPatient') {
    phone.editPatient(patient, r[0] < 0.5 ? { name: `Maria ${Math.floor(r[1] * 100)}` } : { color: pick(['azul', 'verde', 'roxo'], r[1]) });
    return 'ok';
  }
  if (kind === 'zone') {
    const zone = pick(ZONES, r[0]);
    phone.run(() => phone.profiles.setTimeZone(row.id, zone));
    return zone;
  }
  if (kind === 'addMed') {
    if (meds.length >= 5) return 'já há remédios demais';
    phone.addMed(patient, {
      name: `Remédio ${Math.floor(r[0] * 1000)}`,
      doseAmount: pick([1, 0.5, 2], r[1]),
      stockQuantity: Math.floor(r[2] * 20),
      stockKnown: r[3] > 0.3,
      schedule: r[4] < 0.6 ? { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] } : { kind: 'INTERVAL', intervalHours: 12 },
    });
    return 'ok';
  }
  if (kind === 'resolve') {
    const open = phone.db.select().from(doseConflicts).where(isNull(doseConflicts.resolution)).orderBy(asc(doseConflicts.recordedAt)).all();
    if (!open.length) return 'nenhum conflito aberto';
    const resolution = pick(['KEEP_FIRST', 'USE_SECOND', 'BOTH'] as const, r[1]);
    phone.resolve(pick(open, r[0]).uid, resolution);
    return resolution;
  }
  if (!meds.length) return 'sem remédio';
  const med = pick(meds, r[0]);
  const slot = pick(SLOTS, r[1]);
  const where = `${med.name} #${SLOTS.indexOf(slot)}`;
  switch (kind) {
    case 'take':
      return `${where} ${phone.take(med.uid, slot, new Date(slot.getTime() + Math.floor(r[2] * 90) * 60_000))}`;
    case 'skip':
      return `${where} ${phone.skip(med.uid, slot, r[2] < 0.5 ? 'Motivo' : null)}`;
    case 'undo': {
      // Quase sempre o registro mais novo do aparelho: é onde o "desfazer" encontra um envio que ficou sem resposta.
      const last = phone.recorded.filter((d) => phone.hasMed(d.medicationUid) && phone.logs(d.medicationUid).some((l) => l.uid === d.uid)).at(-1);
      if (!last || r[3] > 0.7) {
        phone.undo(med.uid, slot);
        return where;
      }
      phone.undo(last.medicationUid, phone.logs(last.medicationUid).find((l) => l.uid === last.uid)!.scheduledAt);
      return last.uid;
    }
    case 'buy':
      phone.buy(med.uid, 1 + Math.floor(r[1] * 30));
      return med.name;
    case 'count':
      phone.count(med.uid, Math.floor(r[1] * 15));
      return `${med.name} = ${Math.floor(r[1] * 15)}`;
    case 'editMed': {
      const change = pick(
        [
          { instructions: `Nota ${Math.floor(r[2] * 100)}` },
          { doseAmount: pick([0.5, 1, 2, 3], r[2]) },
          { strength: `${Math.floor(r[2] * 100)} mg` },
          { schedule: { kind: 'INTERVAL', intervalHours: 12 } },
          { schedule: { kind: 'FIXED_TIMES', times: ['08:00', '20:00'] } },
        ] as Parameters<Phone['editMed']>[1][],
        r[1],
      );
      phone.editMed(med.uid, change);
      return `${med.name} ${JSON.stringify(change)}`;
    }
    case 'removeMed':
      if (meds.length < 2) return 'é o último remédio';
      phone.removeMed(med.uid);
      return med.name;
    case 'addRx':
      phone.addRx(med.uid, '2026-12-01', r[1] < 0.5 ? new Uint8Array([0xff, 0xd8, Math.floor(r[2] * 255), 0xff, 0xd9]) : undefined);
      return med.name;
    default:
      throw new Error(kind);
  }
}

async function play(script: Step[], accounts: Accounts, log: string[]): Promise<void> {
  const { phones, patient, ana1 } = await sharedPatient(accounts);
  const second = ana1.addMed(patient, { name: 'Metformina', doseAmount: 2, schedule: { kind: 'INTERVAL', intervalHours: 12 } });
  ana1.take(second, SLOTS[0]);
  await settle(phones);

  for (const [i, { who, kind, r }] of script.entries()) {
    const phone = phones[who];
    const note = (text: string) => log.push(`${String(i).padStart(3)} ${phone.name} ${text}`);
    if (kind === 'wait') {
      phone.waitOffline();
      note('passa 1 minuto sem internet');
    } else if (kind === 'clock') {
      phone.skew = r[0] < 0.3 ? 0 : Math.round((r[1] - 0.5) * 4 * 3_600_000);
      note(`relógio ${phone.skew} ms`);
    } else if (kind === 'sync') {
      const random = mulberry32(Math.floor(r[0] * 2 ** 32));
      const during = (): string => {
        const inner = pick(['take', 'undo', 'skip', 'buy', 'editMed'] as const, random());
        return `${inner} ${act(phone, patient, inner, Array.from({ length: 8 }, random))}`;
      };
      const faults: string[] = [];
      let hooks = 0;
      phone.net.random = (method: Method): Fault | null => {
        const x = random();
        const hook = () => {
          hooks++;
          faults.push(`durante: ${during()}`);
        };
        let fault: Fault | null = null;
        if (x < 0.08) fault = 'before';
        else if (x < 0.2) fault = 'after';
        else if (x < 0.28) fault = 'twice';
        else if (x < 0.36 && hooks < 3) fault = { onSend: hook };
        else if (x < 0.44 && hooks < 3) fault = { onReply: hook };
        if (fault) faults.push(`${method}:${typeof fault === 'string' ? fault : Object.keys(fault)[0]}`);
        return fault;
      };
      const outcome = await phone.sync();
      phone.net.heal();
      note(`sync → ${outcome.status} [${faults.join('; ')}]`);
      if (outcome.status === 'partial' || outcome.status === 'signed_out') throw new Error(`ciclo terminou em ${outcome.status}: ${String(outcome.error)}`);
    } else {
      note(`${kind} ${act(phone, patient, kind, r)}`);
    }
  }
  log.push('--- todos com internet');
  await settle(phones);
  expectConverged(phones, patient);
  expectNothingLost(phones);
  expectUndosDelivered(phones);
}

/** Tira pedaços cada vez menores do roteiro enquanto ele continua falhando. */
async function shrink(script: Step[], fails: (s: Step[]) => Promise<boolean>): Promise<Step[]> {
  let current = script;
  for (let size = Math.ceil(script.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let i = 0; i < current.length; ) {
      const candidate = [...current.slice(0, i), ...current.slice(i + size)];
      if (await fails(candidate)) current = candidate;
      else i += size;
    }
  }
  return current;
}

describe('uso aleatório', () => {
  let accounts: Accounts;
  beforeAll(async () => {
    accounts = await createAccounts();
  });

  it.each(SEEDS)(
    'semente %i: todos terminam iguais ao servidor',
    async (seed) => {
      const attempt = async (script: Step[]) => {
        const log: string[] = [];
        try {
          await play(script, accounts, log);
          return null;
        } catch (error) {
          return { error: error as Error, log };
        } finally {
          await cleanUp(accounts);
        }
      };
      let script = makeScript(seed);
      let failure = await attempt(script);
      if (!failure) return;
      if (SHRINK) {
        script = await shrink(script, async (s) => {
          const f = await attempt(s);
          if (f) failure = f;
          return !!f;
        });
      }
      failure.error.message = `Semente ${seed} (SYNC_STEPS=${STEPS}), roteiro de ${script.length} passos:\n${failure.log.join('\n')}\n\n${failure.error.message}`;
      throw failure.error;
    },
    SHRINK ? 1_800_000 : 120_000,
  );
});
