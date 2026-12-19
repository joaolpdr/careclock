import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

function localServer() {
  const out = execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('{')));
}

// As chaves vêm do servidor local em tempo de execução; nenhuma fica no repositório.
const server = localServer();
export const API = server.API_URL;
export const PUBLISHABLE = server.PUBLISHABLE_KEY ?? server.ANON_KEY;
/** Chave secreta do servidor local. Só para preparar e limpar, como faria uma tarefa do servidor. */
export const SECRET = server.SECRET_KEY ?? server.SERVICE_ROLE_KEY;
/** Caixa de e-mails do servidor local (Mailpit): nada sai daqui para a internet. */
export const MAILPIT = server.MAILPIT_URL ?? server.INBUCKET_URL;
if (!['127.0.0.1', 'localhost'].includes(new URL(API).hostname)) throw new Error('Estes testes só rodam no servidor local');

/** Roda SQL como dono do banco, sem RLS. Só para preparar ou conferir. Devolve linhas como objetos. */
export function sql(query) {
  const body = query.trim().replace(/;$/, '');
  const out = execFileSync('psql', [server.DB_URL, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', `with q as (${body}) select coalesce(json_agg(q), '[]') from q`], { encoding: 'utf8' });
  return JSON.parse(out);
}

/** Roda um comando SQL sem resultado (update, insert…). */
export function exec(command) {
  execFileSync('psql', [server.DB_URL, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', command], { encoding: 'utf8' });
}

/** Chamada HTTP crua. `token` nulo = sem login (só a chave pública). */
export async function http(method, path, { token = null, body, headers = {} } = {}) {
  const raw = body instanceof Uint8Array;
  const res = await fetch(API + path, {
    method,
    headers: {
      apikey: PUBLISHABLE,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // resposta que não é JSON (ex.: imagem)
  }
  return { status: res.status, ok: res.ok, data };
}

async function admin(method, path, body) {
  const res = await fetch(`${API}/auth/v1/admin${path}`, {
    method,
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`admin ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

/** Versão atual dos termos (docs/CONTA.md, item 1). */
export const CONSENT_VERSION = 'conta-2026-12';

/**
 * Cria uma pessoa fictícia já com login e, salvo `{ consent: false }`, com os termos aceitos. Métodos:
 * - rpc(nome, args): devolve o resultado; lança Error com message = código do erro (ex.: 'not_found')
 * - http(método, caminho, opções): chamada crua com o login dela
 */
export async function newUser(name = 'pessoa', { consent = true } = {}) {
  const email = `${name.toLowerCase()}-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { id } = await admin('POST', '/users', { email, password, email_confirm: true });
  const login = await http('POST', '/auth/v1/token?grant_type=password', { body: { email, password } });
  if (!login.ok) throw new Error(`login: ${JSON.stringify(login.data)}`);
  const token = login.data.access_token;
  const call = (method, path, options = {}) => http(method, path, { token, ...options });
  const user = {
    id,
    name,
    email,
    token,
    http: call,
    async rpc(fn, args = {}) {
      const res = await call('POST', `/rest/v1/rpc/${fn}`, { body: args });
      if (!res.ok) throw Object.assign(new Error(res.data?.message ?? String(res.status)), { response: res });
      return res.data;
    },
  };
  if (consent) await user.rpc('record_consent', { p_version: CONSENT_VERSION });
  return user;
}

/** Apaga a pessoa de verdade (como faria a exclusão de conta). */
export const deleteUser = (user) => admin('DELETE', `/users/${user.id}`);

export const uuid = randomUUID;

export const patientData = (over = {}) => ({ name: 'Maria', time_zone: 'America/Sao_Paulo', ...over });

export const medicationData = (over = {}) => ({
  name: 'Losartana',
  unit: 'comprimido',
  treatment_type: 'CONTINUOUS',
  prescription_type: 'SIMPLES',
  starts_at: '2026-12-01T11:00:00Z',
  schedule_kind: 'FIXED_TIMES',
  schedule_times: ['08:00', '20:00'],
  dose_amount: 1,
  ...over,
});

/** Argumentos de `record_dose` para a dose das 20:00 de São Paulo, ontem. */
export function doseArgs(medication, over = {}) {
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const at = `${day}T23:00:00Z`;
  return {
    p_id: uuid(),
    p_medication: medication,
    p_scheduled_at: at,
    p_status: 'TAKEN',
    p_amount: 1,
    p_taken_at: at,
    p_note: null,
    p_recorded_at: at,
    p_movement_id: uuid(),
    p_clock: Date.now(),
    p_offline: false,
    ...over,
  };
}

/** Paciente novo com um remédio e estoque contado. */
export async function newPatient(owner, { stock = 10, patient = {}, medication = {} } = {}) {
  const patientId = uuid();
  const medicationId = uuid();
  const { member_id } = await owner.rpc('create_patient', { p_id: patientId, p_display_name: owner.name, p_data: patientData(patient) });
  await owner.rpc('save_medication', { p_patient: patientId, p_id: medicationId, p_data: medicationData(medication) });
  if (stock != null) await owner.rpc('add_stock_movement', { p_id: uuid(), p_medication: medicationId, p_kind: 'COUNT', p_amount: stock, p_clock: Date.now() - 10_000 });
  return { patientId, medicationId, memberId: member_id };
}

/** Convida e aceita. Devolve o member_id do convidado. */
export async function join(owner, patientId, guest) {
  const { code } = await owner.rpc('create_invite', { p_patient: patientId });
  return (await guest.rpc('accept_invite', { p_code: code, p_display_name: guest.name })).member_id;
}

/** Lê tudo do paciente, seguindo `next` até `done`. */
export async function pullAll(user, patientId, after = 0) {
  const all = { members: [], medications: [], prescriptions: [], dose_records: [], dose_conflicts: [], stock_movements: [], tombstones: [] };
  for (;;) {
    const page = await user.rpc('pull_changes', { p_patient: patientId, p_after: after });
    for (const key of Object.keys(all)) all[key].push(...page[key]);
    if (page.done) return { ...all, patient: page.patient, version: page.version };
    after = page.next;
  }
}

/** Estoque como o app calcula (ver src/domain/stock-ledger.ts). */
export function stockOf(movements, medicationId) {
  let quantity = 0;
  const mine = movements.filter((m) => m.medication_id === medicationId).sort((a, b) => a.clock - b.clock || (a.id < b.id ? -1 : 1));
  for (const m of mine) quantity = m.kind === 'COUNT' ? Number(m.amount) : Math.max(0, quantity + Number(m.amount));
  return quantity;
}
