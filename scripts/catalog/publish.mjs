#!/usr/bin/env node
// Publicador do catálogo de medicamentos (docs/CATALOGO.md e docs/SERVIDOR.md, "Catálogo").
//
//   node scripts/catalog/publish.mjs <caminho do catalogo.json>           # servidor de SUPABASE_URL
//   node scripts/catalog/publish.mjs --local <caminho do catalogo.json>   # servidor local (sh supabase/local.sh publish)
//
// Precisa de SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no ambiente (nunca no git). Com --local, lê os dois de `supabase status`.
// Ordem: envia catalog/<version>.json, confere o que ficou público e só então troca catalog/latest.json.
// Assim latest.json nunca aponta para um arquivo incompleto.
import { execFileSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process from 'node:process';

const BUCKET = 'catalog';
const MAX_SIZE = 20 * 1024 * 1024; // igual ao limite da pasta (supabase/migrations/20261217000001_catalogo.sql)
const VERSION = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;

function fail(message) {
  console.error(`Erro: ${message}`);
  process.exit(1);
}

function localServer() {
  let out;
  try {
    out = execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    fail('não consegui ler `supabase status`. O servidor local está ligado? Rode pelo `sh supabase/local.sh publish <arquivo>`.');
  }
  const server = JSON.parse(out.slice(out.indexOf('{')));
  const url = server.API_URL;
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) fail(`--local só serve para o servidor deste computador, não ${url}`);
  return { url, key: server.SECRET_KEY ?? server.SERVICE_ROLE_KEY };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function main() {
  const args = process.argv.slice(2);
  const local = args.includes('--local');
  const files = args.filter((a) => a !== '--local');
  if (files.length !== 1) fail('uso: node scripts/catalog/publish.mjs [--local] <caminho do catalogo.json>');

  const { url, key } = local
    ? localServer()
    : { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  if (!url) fail('falta SUPABASE_URL (endereço do projeto, ex.: https://xxxx.supabase.co).');
  if (!key) fail('falta SUPABASE_SERVICE_ROLE_KEY (chave secreta do projeto). Ponha só no ambiente, nunca em arquivo do git.');
  const base = url.replace(/\/+$/, '');

  // Lê e confere o arquivo antes de mandar qualquer coisa.
  let bytes;
  try {
    bytes = readFileSync(files[0]);
  } catch (e) {
    fail(`não consegui ler ${files[0]}: ${e.message}`);
  }
  if (bytes.length > MAX_SIZE) fail(`o arquivo tem ${bytes.length} bytes; o limite da pasta é ${MAX_SIZE} (20 MiB).`);
  let catalog;
  try {
    catalog = JSON.parse(bytes.toString('utf8'));
  } catch (e) {
    fail(`o arquivo não é JSON válido: ${e.message}`);
  }
  const { version, generatedAt } = catalog ?? {};
  if (typeof version !== 'string' || !VERSION.test(version)) fail(`"version" inválida: ${JSON.stringify(version)} (só letras, números, ".", "_" e "-")`);
  if (typeof generatedAt !== 'string' || Number.isNaN(Date.parse(generatedAt))) fail(`"generatedAt" inválido: ${JSON.stringify(generatedAt)}`);
  if (!Array.isArray(catalog.entries) || catalog.entries.length === 0) fail('"entries" vazio ou ausente.');

  const hash = sha256(bytes);
  const name = `${version}.json`;
  const publicUrl = `${base}/storage/v1/object/public/${BUCKET}/${name}`;
  const auth = { apikey: key, Authorization: `Bearer ${key}` };

  const upload = (path, body, { upsert, cache }) =>
    fetch(`${base}/storage/v1/object/${BUCKET}/${path}`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json', 'cache-control': cache, ...(upsert ? { 'x-upsert': 'true' } : {}) },
      body,
    });
  const download = async (u) => {
    const res = await fetch(`${u}?t=${Date.now()}`, { cache: 'no-store' });
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  };

  // 1) O arquivo da versão. Nunca é trocado: o app só baixa versão nova, então conteúdo diferente com a mesma versão não chegaria a ninguém.
  const res = await upload(name, bytes, { upsert: false, cache: 'max-age=31536000, immutable' });
  if (!res.ok) {
    const text = await res.text();
    const exists = res.status === 409 || /already exists|Duplicate/i.test(text);
    if (!exists) fail(`envio de ${BUCKET}/${name} recusado (${res.status}): ${text}`);
    const current = await download(publicUrl);
    if (!current || sha256(current) !== hash) {
      fail(`${BUCKET}/${name} já existe com outro conteúdo. Uma versão publicada não muda: gere o catálogo com outra "version" (ex.: "${version}.2").`);
    }
    console.log(`${BUCKET}/${name} já estava publicado com o mesmo conteúdo.`);
  } else {
    console.log(`Enviado ${BUCKET}/${name} (${bytes.length} bytes).`);
  }

  // 2) Confere o que qualquer um baixa, sem login.
  const check = await download(publicUrl);
  if (!check) fail(`${publicUrl} não abre sem login. latest.json não foi trocado.`);
  if (sha256(check) !== hash) fail(`o arquivo público não confere com o local (sha256). latest.json não foi trocado.`);

  // 3) Só agora aponta latest.json para a versão nova.
  const latest = { version, url: publicUrl, sha256: hash, size: bytes.length, generatedAt };
  const done = await upload('latest.json', JSON.stringify(latest, null, 2), { upsert: true, cache: 'max-age=60' });
  if (!done.ok) fail(`envio de ${BUCKET}/latest.json recusado (${done.status}): ${await done.text()}. A versão nova ficou guardada, mas latest.json não mudou.`);

  console.log(`Publicado: ${BUCKET}/latest.json → versão ${version}`);
  console.log(JSON.stringify(latest, null, 2));
}

main().catch((e) => fail(e.message));
