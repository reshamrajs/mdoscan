// Tests for Google ID-token checking, sessions and the allow-list (functions/_auth.js).
import test from 'node:test';
import assert from 'node:assert';
import { verifyGoogleIdToken, signSession, readSession, emailAllowed, b64url } from '../functions/_auth.js';

const enc = new TextEncoder();
const CLIENT = 'test-client.apps.googleusercontent.com';
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
const now = Math.floor(Date.now() / 1000);

async function token(payload, header = { alg: 'RS256', kid: 'k1', typ: 'JWT' }) {
  const h = b64url.enc(enc.encode(JSON.stringify(header))), p = b64url.enc(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, enc.encode(h + '.' + p));
  return `${h}.${p}.${b64url.enc(sig)}`;
}
const good = { iss: 'https://accounts.google.com', aud: CLIENT, sub: '1234567890', email: 'Teacher@Example.com', email_verified: true, name: 'A Teacher', iat: now, exp: now + 3600 };

test('accepts a valid Google token and lower-cases the email', async () => {
  const u = await verifyGoogleIdToken(await token(good), CLIENT, [jwk]);
  assert.deepStrictEqual([u.sub, u.email, u.name], ['1234567890', 'teacher@example.com', 'A Teacher']);
});
test('rejects a token for another app', async () => {
  await assert.rejects(verifyGoogleIdToken(await token({ ...good, aud: 'other' }), CLIENT, [jwk]), /another app/);
});
test('rejects an expired token', async () => {
  await assert.rejects(verifyGoogleIdToken(await token({ ...good, exp: now - 3600 }), CLIENT, [jwk]), /expired/);
});
test('rejects a wrong issuer', async () => {
  await assert.rejects(verifyGoogleIdToken(await token({ ...good, iss: 'evil.com' }), CLIENT, [jwk]), /issuer/);
});
test('rejects a tampered payload', async () => {
  const [h, , s] = (await token(good)).split('.');
  const forged = b64url.enc(enc.encode(JSON.stringify({ ...good, sub: 'someone-else' })));
  await assert.rejects(verifyGoogleIdToken(`${h}.${forged}.${s}`, CLIENT, [jwk]), /signature/);
});
test('rejects unknown key and alg "none"', async () => {
  await assert.rejects(verifyGoogleIdToken(await token(good, { alg: 'RS256', kid: 'zz' }), CLIENT, [jwk]), /unknown/);
  await assert.rejects(verifyGoogleIdToken(await token(good, { alg: 'none', kid: 'k1' }), CLIENT, [jwk]), /algorithm/);
});

const SECRET = 'a-long-test-secret-value-123456';
test('session round-trip, tamper and expiry', async () => {
  const t = await signSession({ sub: 's1', email: 'x@y.z', exp: now + 60 }, SECRET);
  assert.strictEqual((await readSession(t, SECRET)).sub, 's1');
  assert.strictEqual(await readSession(t, 'another-secret-value-xyz'), null);
  const [, s] = t.split('.');
  const p2 = b64url.enc(enc.encode(JSON.stringify({ sub: 's2', email: 'x@y.z', exp: now + 60 })));
  assert.strictEqual(await readSession(`${p2}.${s}`, SECRET), null);
  assert.strictEqual(await readSession(await signSession({ sub: 's1', exp: now - 1 }, SECRET), SECRET), null);
  assert.strictEqual(await readSession('', SECRET), null);
});

test('allow-list: empty allows all, emails and @domains', () => {
  assert.ok(emailAllowed('any@gmail.com', ''));
  assert.ok(emailAllowed('t@upes.ac.in', '@upes.ac.in'));
  assert.ok(emailAllowed('me@gmail.com', 'me@gmail.com, @upes.ac.in'));
  assert.ok(!emailAllowed('other@gmail.com', 'me@gmail.com, @upes.ac.in'));
  assert.ok(!emailAllowed('x@notupes.ac.in.evil.com', '@upes.ac.in'));
});
