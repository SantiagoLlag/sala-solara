// npm test (Node 22.18+ runs TypeScript directly). Covers the request checks of /api/session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSessionRequest, parseOrigins, parseSessionBody, verifyTurnstile } from './session-guard.ts';

const URL_ = 'https://room.example/api/session';
const req = (method: string, headers: Record<string, string>) => ({ method, url: URL_, headers: new Headers(headers) });
const good = { origin: 'https://room.example', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

test('accepts a same-origin JSON POST', () => {
  assert.deepEqual(checkSessionRequest(req('POST', good)), { ok: true });
});

test('accepts a JSON POST with charset and no Sec-Fetch-Site (older browser)', () => {
  const { 'sec-fetch-site': _, ...rest } = good;
  assert.deepEqual(checkSessionRequest(req('POST', { ...rest, 'content-type': 'application/json; charset=utf-8' })), { ok: true });
});

test('rejects GET and other methods with 405', () => {
  for (const m of ['GET', 'HEAD', 'PUT', 'OPTIONS']) {
    const r = checkSessionRequest(req(m, good));
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 405);
  }
});

test('rejects cross-site and same-site requests', () => {
  for (const site of ['cross-site', 'same-site', 'none']) {
    const r = checkSessionRequest(req('POST', { ...good, 'sec-fetch-site': site }));
    assert.equal(!r.ok && r.status, 403);
  }
});

test('rejects a missing or foreign Origin', () => {
  const { origin: _, ...noOrigin } = good;
  assert.equal(checkSessionRequest(req('POST', noOrigin)).ok, false);
  for (const origin of ['https://evil.example', 'http://room.example', 'https://room.example.evil.example', 'null']) {
    const r = checkSessionRequest(req('POST', { ...good, origin }));
    assert.equal(!r.ok && r.status, 403, origin);
  }
});

test('accepts an extra allowed origin', () => {
  const headers = { ...good, origin: 'https://www.room.example' };
  assert.equal(checkSessionRequest(req('POST', headers)).ok, false);
  assert.deepEqual(checkSessionRequest(req('POST', headers), ['https://www.room.example']), { ok: true });
});

test('rejects non-JSON bodies with 415', () => {
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', '']) {
    const r = checkSessionRequest(req('POST', { ...good, 'content-type': type }));
    assert.equal(!r.ok && r.status, 415, type);
  }
});

test('parseOrigins normalizes and drops invalid entries', () => {
  assert.deepEqual(parseOrigins(undefined), []);
  assert.deepEqual(parseOrigins(' https://a.example/ , nope, ftp://b.example, http://localhost:4321/x '), [
    'https://a.example',
    'http://localhost:4321',
  ]);
});

test('parseSessionBody reads lang and token', () => {
  assert.deepEqual(parseSessionBody('{"lang":"es","token":"t"}'), { lang: 'ES', token: 't' });
  assert.deepEqual(parseSessionBody('{"lang":"en"}'), { lang: 'EN', token: null });
  assert.deepEqual(parseSessionBody('{"lang":"fr","token":5}'), { lang: null, token: null });
  assert.deepEqual(parseSessionBody(''), { lang: null, token: null });
  assert.equal(parseSessionBody('not json'), null);
  assert.equal(parseSessionBody('[1]'), null);
  assert.equal(parseSessionBody('"x"'), null);
  assert.equal(parseSessionBody(JSON.stringify({ lang: 'es', pad: 'x'.repeat(5000) })), null);
});

test('verifyTurnstile passes only on success: true', async () => {
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  assert.equal(await verifyTurnstile('s', 'tok', '1.2.3.4', answer(200, { success: true })), true);
  assert.equal(await verifyTurnstile('s', 'tok', undefined, answer(200, { success: false })), false);
  assert.equal(await verifyTurnstile('s', 'tok', undefined, answer(500, { success: true })), false);
  assert.equal(await verifyTurnstile('s', null, undefined, answer(200, { success: true })), false);
  const broken = (async () => {
    throw new Error('network');
  }) as typeof fetch;
  assert.equal(await verifyTurnstile('s', 'tok', undefined, broken), false);
});

test('verifyTurnstile sends secret, token and remote IP', async () => {
  let sent: URLSearchParams | null = null;
  const capture = (async (_url: unknown, init?: RequestInit) => {
    sent = init?.body as URLSearchParams;
    return new Response('{"success":true}');
  }) as typeof fetch;
  await verifyTurnstile('sec', 'tok', '1.2.3.4', capture);
  assert.equal(sent!.get('secret'), 'sec');
  assert.equal(sent!.get('response'), 'tok');
  assert.equal(sent!.get('remoteip'), '1.2.3.4');
});
