import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import type { ChangesPage } from '../types';

interface Server {
  api: string;
  database: string;
  publishable: string;
  secret: string;
}

const server = JSON.parse(process.env.SYNC_E2E_SERVER ?? '{}') as Server;
export const API = server.api;
export const PUBLISHABLE = server.publishable;

function psql(command: string): string {
  return execFileSync('psql', [server.database, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', command], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Consulta como dono do banco, sem RLS: é a verdade contra a qual os celulares são comparados. */
export function sql<T = Record<string, unknown>>(query: string): T[] {
  return JSON.parse(psql(`with q as (${query}) select coalesce(json_agg(q), '[]') from q`)) as T[];
}

async function request(method: string, path: string, token: string, key: string, body?: unknown) {
  const res = await fetch(API + path, {
    method,
    headers: { apikey: key, ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, data: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

/** Uma conta fictícia. `rpc` fala direto com o servidor, sem passar pelo app. */
export interface Account {
  id: string;
  name: string;
  token: string;
  rpc<T = Record<string, unknown>>(fn: string, args?: Record<string, unknown>): Promise<T>;
}

export async function createAccount(name: string): Promise<Account> {
  const email = `${name.toLowerCase()}-${randomUUID()}@example.test`;
  const password = randomUUID();
  const created = await request('POST', '/auth/v1/admin/users', server.secret, server.secret, { email, password, email_confirm: true });
  if (!created.ok) throw new Error(`criar conta: ${created.status} ${JSON.stringify(created.data)}`);
  const login = await request('POST', '/auth/v1/token?grant_type=password', '', PUBLISHABLE, { email, password });
  if (!login.ok) throw new Error(`login: ${login.status} ${JSON.stringify(login.data)}`);
  const token = login.data!.access_token as string;
  const account: Account = {
    id: created.data!.id as string,
    name,
    token,
    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      const res = await request('POST', `/rest/v1/rpc/${fn}`, token, PUBLISHABLE, args);
      if (!res.ok) throw new Error(String(res.data?.message ?? res.status));
      return res.data as T;
    },
  };
  // Sem o aceite dos termos o servidor recusa criar paciente (docs/CONTA.md, item 1).
  await account.rpc('record_consent', { p_version: 'conta-2026-12' });
  return account;
}

/** Deixa as contas sem nenhum paciente. Só toca no que é destas contas de teste. */
export async function clearAccounts(accounts: Account[]): Promise<void> {
  for (const account of accounts) {
    for (const p of await account.rpc<{ patient_id: string; role: string }[]>('my_patients')) {
      if (p.role === 'PRINCIPAL') await account.rpc('delete_patient', { p_patient: p.patient_id });
    }
  }
}

/** Convida e aceita. Devolve o `member_id` do convidado. */
export async function join(principal: Account, patientUid: string, guest: Account): Promise<string> {
  const { code } = await principal.rpc<{ code: string }>('create_invite', { p_patient: patientUid });
  const res = await guest.rpc<{ status: string; member_id: string }>('accept_invite', { p_code: code, p_display_name: guest.name });
  if (res.status !== 'ok') throw new Error(`convite: ${res.status}`);
  return res.member_id;
}

type Tables = Pick<
  ChangesPage,
  'patient' | 'members' | 'medications' | 'prescriptions' | 'dose_records' | 'dose_conflicts' | 'stock_movements' | 'tombstones'
>;

/** Tudo o que o servidor guarda de um paciente. Nulo se ele não existe. */
export function readServer(patientUid: string): Tables | null {
  const rows = (table: string) => `(select coalesce(json_agg(r), '[]') from public.${table} r where r.patient_id = p.id) as ${table}`;
  const [row] = sql<Tables>(
    `select to_json(p) as patient, ${['members', 'medications', 'prescriptions', 'dose_records', 'dose_conflicts', 'stock_movements', 'tombstones']
      .map(rows)
      .join(', ')} from public.patients p where p.id = '${patientUid}'`,
  );
  return row ?? null;
}

export const MAILPIT = 'http://127.0.0.1:54324';

/** Último código de 6 dígitos mandado para `email`, lido no Mailpit (o "e-mail" do servidor local). */
export async function codeFromMailpit(email: string, timeoutMs = 15_000): Promise<string> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages = [] } = (await search.json()) as { messages?: { ID: string }[] };
    if (messages.length) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json()) as { Text?: string; HTML?: string };
      const code = /\b(\d{6})\b/.exec(`${message.Text ?? ''} ${message.HTML ?? ''}`)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('O código não chegou ao Mailpit');
}

/**
 * Código de login gerado pelo administrador, sem e-mail. Serve para entrar de novo na mesma conta
 * sem esperar os 60 s entre envios; o app confere o código pelo mesmo caminho (verifyOtp).
 */
export async function adminCode(email: string): Promise<string> {
  const res = await request('POST', '/auth/v1/admin/generate_link', server.secret, server.secret, { type: 'magiclink', email });
  const code = res.data?.email_otp ?? (res.data?.properties as Record<string, unknown> | undefined)?.email_otp;
  if (!res.ok || typeof code !== 'string') throw new Error(`gerar código: ${res.status}`);
  return code;
}
