// Pasta pública do catálogo de medicamentos e publicador (docs/SERVIDOR.md, "Catálogo"; docs/CATALOGO.md).
// Qualquer um lê; só a chave secreta escreve. As pastas privadas continuam privadas.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { API, SECRET, deleteUser, http, newPatient, newUser, sql, uuid } from './helpers.mjs';

const BUCKET = 'catalog';
const PUBLIC = `${API}/storage/v1/object/public/${BUCKET}`;
const PUBLISHER = new URL('../../scripts/catalog/publish.mjs', import.meta.url).pathname;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const show = (res) => `${res.status} ${JSON.stringify(res.data)}`;

const dir = mkdtempSync(join(tmpdir(), 'careclock-catalogo-'));
const people = [];
const created = new Set(); // arquivos de teste a apagar no fim
let previousLatest = null; // latest.json que já estava lá (ex.: o catálogo real publicado no local)

/** Baixa como o app: endereço público, sem chave e sem login. */
async function getPublic(name) {
  const res = await fetch(`${PUBLIC}/${name}?t=${uuid()}`);
  return { status: res.status, ok: res.ok, bytes: Buffer.from(await res.arrayBuffer()) };
}

/** Chamada com a chave secreta, como o publicador. */
function asService(method, path, { body, headers = {} } = {}) {
  const raw = body instanceof Uint8Array || typeof body === 'string';
  return fetch(`${API}/storage/v1${path}`, {
    method,
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
}

function catalogFile(version, extra = {}) {
  const content = JSON.stringify({
    version,
    generatedAt: new Date().toISOString(),
    source: 'ANVISA/CMED',
    entries: [{ id: 'cmed:000000000000001', brand: 'Remédio de mentira', activeIngredient: 'nada', packageSize: 30 }],
    ...extra,
  });
  const path = join(dir, `${uuid()}.json`);
  writeFileSync(path, content);
  return { path, bytes: Buffer.from(content) };
}

function publish(path, { local = true, env = {} } = {}) {
  const clean = { ...process.env };
  delete clean.SUPABASE_URL;
  delete clean.SUPABASE_SERVICE_ROLE_KEY;
  const res = spawnSync('node', [PUBLISHER, ...(local ? ['--local'] : []), path], { encoding: 'utf8', env: { ...clean, ...env } });
  return { code: res.status, out: res.stdout + res.stderr };
}

function track(version) {
  created.add(`${version}.json`);
  return version;
}

const objects = () => sql(`select name, metadata->>'eTag' as etag, updated_at from storage.objects where bucket_id = '${BUCKET}' order by name`);
const bucketRows = () => sql(`select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id`);

before(async () => {
  const latest = await getPublic('latest.json');
  if (latest.ok) previousLatest = latest.bytes;
});

after(async () => {
  if (previousLatest) {
    await asService('POST', `/object/${BUCKET}/latest.json`, { body: previousLatest, headers: { 'Content-Type': 'application/json', 'x-upsert': 'true', 'cache-control': 'max-age=60' } });
  } else {
    created.add('latest.json');
  }
  await asService('DELETE', `/object/${BUCKET}`, { body: { prefixes: [...created] } });
  for (const user of people) await deleteUser(user);
  rmSync(dir, { recursive: true, force: true });
});

describe('pasta pública do catálogo', () => {
  test('existe, é pública, só JSON e até 20 MiB', () => {
    const row = bucketRows().find((b) => b.id === BUCKET);
    assert.deepEqual(row, { id: BUCKET, public: true, file_size_limit: 20 * 1024 * 1024, allowed_mime_types: ['application/json'] });
  });

  test('as outras pastas continuam privadas', () => {
    assert.deepEqual(bucketRows().filter((b) => b.id !== BUCKET).map((b) => [b.id, b.public]), [['prescriptions', false]]);
  });

  test('nenhuma política do Storage cita a pasta do catálogo (escrita só com a chave secreta)', () => {
    const policies = sql(`select policyname, cmd from pg_policies where schemaname = 'storage' and (coalesce(qual, '') || coalesce(with_check, '')) like '%catalog%'`);
    assert.deepEqual(policies, []);
  });
});

describe('publicador', () => {
  test('envia a versão e o latest.json; sem login, o app baixa os dois e o sha256 confere', async () => {
    const version = track(`teste-${uuid()}`);
    const file = catalogFile(version);
    const res = publish(file.path);
    assert.equal(res.code, 0, res.out);

    const latest = await getPublic('latest.json');
    assert.ok(latest.ok, `latest.json: ${latest.status}`);
    const info = JSON.parse(latest.bytes.toString('utf8'));
    assert.deepEqual(Object.keys(info).sort(), ['generatedAt', 'sha256', 'size', 'url', 'version']);
    assert.equal(info.version, version);
    assert.equal(info.url, `${PUBLIC}/${version}.json`);
    assert.equal(info.sha256, sha256(file.bytes));
    assert.equal(info.size, file.bytes.length);

    const data = await fetch(info.url);
    assert.ok(data.ok, `arquivo: ${data.status}`);
    assert.equal(data.headers.get('content-type'), 'application/json');
    assert.equal(sha256(Buffer.from(await data.arrayBuffer())), info.sha256);
    assert.match(String((await fetch(`${PUBLIC}/latest.json`)).headers.get('cache-control')), /max-age=60/);
  });

  test('rodar de novo com o mesmo arquivo não quebra nada', async () => {
    const version = track(`teste-${uuid()}`);
    const file = catalogFile(version);
    assert.equal(publish(file.path).code, 0);
    const res = publish(file.path);
    assert.equal(res.code, 0, res.out);
    assert.match(res.out, /mesmo conteúdo/);
    assert.equal(JSON.parse((await getPublic('latest.json')).bytes).sha256, sha256(file.bytes));
  });

  test('versão já publicada com outro conteúdo: recusa e não mexe no latest.json', async () => {
    const version = track(`teste-${uuid()}`);
    assert.equal(publish(catalogFile(version).path).code, 0);
    const before = (await getPublic('latest.json')).bytes;
    const res = publish(catalogFile(version, { source: 'outra coisa' }).path);
    assert.equal(res.code, 1);
    assert.match(res.out, /já existe com outro conteúdo/);
    assert.deepEqual((await getPublic('latest.json')).bytes, before);
  });

  test('sem chave ou sem endereço: erro claro, nada enviado', () => {
    const state = objects();
    const file = catalogFile(`teste-${uuid()}`);
    const noKey = publish(file.path, { local: false, env: { SUPABASE_URL: API } });
    assert.equal(noKey.code, 1);
    assert.match(noKey.out, /falta SUPABASE_SERVICE_ROLE_KEY/);
    const noUrl = publish(file.path, { local: false, env: { SUPABASE_SERVICE_ROLE_KEY: SECRET } });
    assert.equal(noUrl.code, 1);
    assert.match(noUrl.out, /falta SUPABASE_URL/);
    const wrongKey = publish(file.path, { local: false, env: { SUPABASE_URL: API, SUPABASE_SERVICE_ROLE_KEY: 'chave-errada' } });
    assert.equal(wrongKey.code, 1, wrongKey.out);
    assert.deepEqual(objects(), state);
  });

  test('arquivo inválido é recusado antes de enviar', () => {
    const state = objects();
    const bad = [
      catalogFile('../fora', {}),
      catalogFile(`teste-${uuid()}`, { entries: [] }),
      catalogFile(`teste-${uuid()}`, { generatedAt: 'ontem' }),
    ];
    const notJson = join(dir, 'quebrado.json');
    writeFileSync(notJson, '{ isto não é json');
    for (const path of [...bad.map((f) => f.path), notJson, join(dir, 'nao-existe.json')]) {
      const res = publish(path);
      assert.equal(res.code, 1, `${path}: ${res.out}`);
      assert.match(res.out, /^Erro: /m);
    }
    assert.deepEqual(objects(), state);
  });
});

describe('ninguém além da chave secreta escreve no catálogo', () => {
  let joao;
  before(async () => {
    joao = await newUser('Joao');
    people.push(joao);
    // Garante um latest.json e uma versão para atacar.
    assert.equal(publish(catalogFile(track(`teste-${uuid()}`)).path).code, 0);
  });

  test('sem login e com login: enviar, trocar, mover, copiar e apagar falham', async () => {
    const latestInfo = JSON.parse((await getPublic('latest.json')).bytes);
    const versionName = `${latestInfo.version}.json`;
    const state = { objects: objects(), latest: (await getPublic('latest.json')).bytes };
    const fake = JSON.stringify({ version: 'falso', url: 'https://example.test/x.json', sha256: '0'.repeat(64), size: 1 });
    const JSONH = { 'Content-Type': 'application/json' };
    for (const [who, token] of [['sem login', null], ['João (logado)', joao.token]]) {
      const call = (method, path, options = {}) => http(method, `/storage/v1${path}`, { token, ...options });
      const attempts = [
        ['enviar arquivo novo', call('POST', `/object/${BUCKET}/novo-${uuid()}.json`, { body: fake, headers: JSONH })],
        ['trocar latest.json (POST x-upsert)', call('POST', `/object/${BUCKET}/latest.json`, { body: fake, headers: { ...JSONH, 'x-upsert': 'true' } })],
        ['trocar latest.json (PUT)', call('PUT', `/object/${BUCKET}/latest.json`, { body: fake, headers: JSONH })],
        ['trocar a versão (PUT x-upsert)', call('PUT', `/object/${BUCKET}/${versionName}`, { body: fake, headers: { ...JSONH, 'x-upsert': 'true' } })],
        ['link de envio assinado', call('POST', `/object/upload/sign/${BUCKET}/novo-${uuid()}.json`, { body: {} })],
        ['link de envio assinado por cima do latest', call('POST', `/object/upload/sign/${BUCKET}/latest.json`, { body: {}, headers: { 'x-upsert': 'true' } })],
        ['mover latest.json', call('POST', '/object/move', { body: { bucketId: BUCKET, sourceKey: 'latest.json', destinationKey: `x-${uuid()}.json` } })],
        ['copiar por cima do latest', call('POST', '/object/copy', { body: { bucketId: BUCKET, sourceKey: versionName, destinationKey: 'latest.json' }, headers: { 'x-upsert': 'true' } })],
        ['apagar latest.json', call('DELETE', `/object/${BUCKET}/latest.json`)],
        ['apagar a versão', call('DELETE', `/object/${BUCKET}/${versionName}`)],
      ];
      for (const [label, promise] of attempts) {
        const res = await promise;
        assert.ok(!res.ok, `${who}, ${label}: ${show(res)}`);
      }
      // Apagar em lote responde 200 com lista vazia quando não apaga nada.
      const many = await call('DELETE', `/object/${BUCKET}`, { body: { prefixes: ['latest.json', versionName] } });
      assert.ok(!many.ok || (Array.isArray(many.data) && many.data.length === 0), `${who}, apagar em lote: ${show(many)}`);
    }
    assert.deepEqual({ objects: objects(), latest: (await getPublic('latest.json')).bytes }, state);
  });

  test('sem login e com login: ninguém muda, esvazia nem apaga a pasta', async () => {
    const state = { buckets: bucketRows(), objects: objects() };
    for (const [who, token] of [['sem login', null], ['João (logado)', joao.token]]) {
      for (const [method, path, body] of [
        ['PUT', `/bucket/${BUCKET}`, { public: false, file_size_limit: 1 }],
        ['PUT', `/bucket/${BUCKET}`, { public: true, allowed_mime_types: ['text/html'] }],
        ['DELETE', `/bucket/${BUCKET}`],
      ]) {
        const res = await http(method, `/storage/v1${path}`, { token, body });
        assert.ok(!res.ok, `${who}, ${method} ${path}: ${show(res)}`);
      }
      await http('POST', `/storage/v1/bucket/${BUCKET}/empty`, { token, body: {} }); // pode responder 200 sem apagar nada
    }
    assert.deepEqual({ buckets: bucketRows(), objects: objects() }, state);
  });
});

describe('limites da pasta (mesmo com a chave secreta)', () => {
  test('só JSON', async () => {
    const res = await asService('POST', `/object/${BUCKET}/x-${uuid()}.html`, { body: '<h1>oi</h1>', headers: { 'Content-Type': 'text/html' } });
    assert.ok(!res.ok, `HTML aceito: ${res.status}`);
  });

  test('aceita arquivo acima de 5 MiB e recusa acima de 20 MiB', async () => {
    const json = (mib) => `{"x":"${'a'.repeat(mib * 1024 * 1024)}"}`;
    const ok = `x-${uuid()}.json`;
    created.add(ok);
    const big = await asService('POST', `/object/${BUCKET}/${ok}`, { body: json(6), headers: { 'Content-Type': 'application/json' } });
    assert.ok(big.ok, `6 MiB recusado: ${big.status} ${await big.text()}`);
    const tooBig = `x-${uuid()}.json`;
    created.add(tooBig);
    const res = await asService('POST', `/object/${BUCKET}/${tooBig}`, { body: json(21), headers: { 'Content-Type': 'application/json' } });
    assert.ok(!res.ok, `21 MiB aceito: ${res.status}`);
  });
});

describe('as pastas privadas não viram públicas', () => {
  test('a foto de receita não abre pelo endereço público, nem para o dono', async () => {
    const owner = await newUser('Dona');
    people.push(owner);
    const { patientId } = await newPatient(owner);
    const path = `${patientId}/${uuid()}.jpg`;
    const up = await owner.http('POST', `/storage/v1/object/prescriptions/${path}`, { body: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), headers: { 'Content-Type': 'image/jpeg' } });
    assert.ok(up.ok, `controle: envio da foto: ${show(up)}`);
    const anon = await fetch(`${API}/storage/v1/object/public/prescriptions/${path}`);
    assert.ok(!anon.ok, `sem login: ${anon.status}`);
    const mine = await owner.http('GET', `/storage/v1/object/public/prescriptions/${path}`);
    assert.ok(!mine.ok, `dona pelo endereço público: ${show(mine)}`);
    assert.ok((await owner.http('GET', `/storage/v1/object/authenticated/prescriptions/${path}`)).ok, 'controle: a dona abre com login');
    await owner.rpc('delete_patient', { p_patient: patientId }); // a conta só se apaga sem paciente principal
  });
});
