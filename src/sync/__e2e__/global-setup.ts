import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const LOCAL = ['127.0.0.1', 'localhost', '[::1]'];

/**
 * Lê endereço e chaves do servidor local e os passa aos testes só pela memória do processo.
 * Nada é gravado, e qualquer endereço que não seja deste computador é recusado.
 */
export default function setup() {
  process.env.TZ = 'America/Sao_Paulo';
  const env = {
    ...process.env,
    DOCKER_HOST: process.env.DOCKER_HOST ?? `unix://${process.env.HOME}/.colima/careclock/docker.sock`,
    DOCKER_CONFIG: process.env.DOCKER_CONFIG ?? `${tmpdir()}/careclock-docker`,
  };
  let out: string;
  try {
    out = execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    throw new Error('O servidor local não respondeu. Ligue com: sh supabase/local.sh start');
  }
  const status = JSON.parse(out.slice(out.indexOf('{'))) as Record<string, string | undefined>;
  const api = status.API_URL ?? '';
  const database = status.DB_URL ?? '';
  for (const address of [api, database]) {
    if (!LOCAL.includes(new URL(address).hostname)) throw new Error('Estes testes só rodam no servidor local');
  }
  process.env.SYNC_E2E_SERVER = JSON.stringify({
    api,
    database,
    publishable: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
    secret: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY,
  });
}
