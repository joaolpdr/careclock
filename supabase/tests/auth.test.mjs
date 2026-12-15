// Login por código de e-mail (docs/CONTA.md). O e-mail não sai do computador: cai no Mailpit do servidor local.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, describe, test } from 'node:test';

import { MAILPIT, deleteUser, http, newUser, sql } from './helpers.mjs';

const created = [];
after(async () => {
  for (const user of created) await deleteUser(user).catch(() => {});
});

const newEmail = (name) => `${name}-${crypto.randomUUID()}@example.test`;
const sendCode = (email) => http('POST', '/auth/v1/otp', { body: { email } });
const verify = (email, token) => http('POST', '/auth/v1/verify', { body: { email, token, type: 'email' } });

/** Espera o e-mail chegar no Mailpit e devolve assunto, texto e HTML. */
async function inbox(email) {
  for (let i = 0; i < 50; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = await res.json();
    if (messages?.length) {
      assert.equal(messages.length, 1, 'chegou mais de um e-mail');
      const message = await (await fetch(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json();
      return { subject: message.Subject, text: message.Text, html: message.HTML };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`nenhum e-mail para ${email}`);
}

const codeIn = (mail) => mail.text.match(/\b(\d{6})\b/)?.[1];

function checkMail(mail) {
  assert.match(mail.subject, /CareClock/);
  assert.match(mail.text, /código/, 'em português');
  assert.ok(codeIn(mail), `sem código de 6 dígitos: ${mail.text}`);
  assert.ok(!/https?:\/\//.test(mail.text + mail.html), 'o e-mail não pode ter link');
  assert.ok(!/remédio|paciente|dose|receita/i.test(mail.text + mail.html), 'o e-mail não pode falar de saúde');
}

describe('login por código de e-mail', () => {
  test('a configuração local: 6 dígitos, 10 min, cadastro aberto, sem link de confirmação', () => {
    const config = readFileSync(new URL('../config.jsonc', import.meta.url), 'utf8');
    const value = (key) => config.match(new RegExp(`^\\s*"${key}":\\s*([^,\\n]+)`, 'm'))?.[1];
    assert.equal(value('otp_length'), '6');
    assert.equal(value('otp_expiry'), '600');
    assert.equal(value('enable_signup'), 'true');
    assert.equal(value('enable_confirmations'), 'false');
  });

  test('conta nova: o código cria a pessoa, chega por e-mail e devolve a sessão', async () => {
    const email = newEmail('nova');
    const sent = await sendCode(email);
    assert.ok(sent.ok, JSON.stringify(sent));
    const [user] = sql(`select id, email_confirmed_at from auth.users where email = '${email}'`);
    assert.ok(user, 'a pessoa deveria ter sido criada');
    created.push(user);

    const mail = await inbox(email);
    checkMail(mail);
    const code = codeIn(mail);

    const wrong = await verify(email, code === '000000' ? '111111' : '000000');
    assert.equal(wrong.status, 403, `código errado: ${JSON.stringify(wrong.data)}`);
    assert.equal(wrong.data.access_token, undefined);

    const session = await verify(email, code);
    assert.ok(session.ok, JSON.stringify(session.data));
    assert.ok(session.data.access_token && session.data.refresh_token);
    assert.equal(session.data.user.id, user.id);
    assert.ok(session.data.user.email_confirmed_at, 'o código confirma o e-mail');

    // A sessão vale na API, e a conta nova ainda não aceitou os termos.
    const token = session.data.access_token;
    const mine = await http('POST', '/rest/v1/rpc/my_patients', { token, body: {} });
    assert.deepEqual(mine.data, []);
    const blocked = await http('POST', '/rest/v1/rpc/create_patient', { token, body: { p_id: crypto.randomUUID(), p_display_name: 'Eu', p_data: { name: 'Eu', time_zone: 'America/Sao_Paulo' } } });
    assert.equal(blocked.data?.message, 'consent_required');

    const reused = await verify(email, code);
    assert.ok(!reused.ok, 'o código só vale uma vez');
  });

  test('pedir outro código antes de 60 s é recusado', async () => {
    const email = newEmail('pressa');
    assert.ok((await sendCode(email)).ok);
    created.push(sql(`select id from auth.users where email = '${email}'`)[0]);
    const again = await sendCode(email);
    assert.equal(again.status, 429, JSON.stringify(again.data));
    await inbox(email); // só o primeiro chegou
  });

  test('conta existente entra pelo mesmo caminho', async () => {
    const old = await newUser('antiga');
    created.push(old);
    assert.ok((await sendCode(old.email)).ok);
    const mail = await inbox(old.email);
    checkMail(mail);
    const session = await verify(old.email, codeIn(mail));
    assert.ok(session.ok, JSON.stringify(session.data));
    assert.equal(session.data.user.id, old.id);
  });
});
