import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { authorize, validateIdToken } from '../oauth.mjs';

test('OAuth rejects mismatched state and exchanges the OpenAI-issued client with PKCE', async () => {
  let authorization;
  let exchange;
  const result = await authorize({
    hostId: 'urn:uuid:123',
    openBrowser: async url => {
      authorization = new URL(url);
      const callback = new URL(authorization.searchParams.get('redirect_uri'));
      callback.search = '?state=wrong&code=bad&client_id=oaiapp_test';
      assert.equal((await fetch(callback)).status, 400);
      callback.search = '?state=' + authorization.searchParams.get('state') + '&code=good&client_id=oaiapp_test';
      assert.equal((await fetch(callback)).status, 200);
    },
    exchange: async form => {
      exchange = form;
      return { id_token: 'fixture', token_type: 'Bearer', access_token: 'fixture', expires_in: 3600, scope: 'openid' };
    },
    validate: async (_token, clientId, nonce) => {
      assert.equal(clientId, 'oaiapp_test');
      assert.equal(nonce, authorization.searchParams.get('nonce'));
      return { sub: 'fixture-user' };
    },
  });
  assert.equal(result.clientId, 'oaiapp_test');
  assert.equal(authorization.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(exchange.code, 'good');
  assert.equal(exchange.redirect_uri, authorization.searchParams.get('redirect_uri'));
  assert.equal(createHash('sha256').update(exchange.code_verifier).digest('base64url'), authorization.searchParams.get('code_challenge'));
});

test('ID token requires a valid OpenAI signature and the pending audience and nonce', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key' };
  const encoded = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { iss: 'https://auth.openai.com', aud: 'client', sub: 'user', nonce: 'nonce', exp: Math.floor(Date.now() / 1000) + 300 };
  const makeToken = payload => {
    const input = encoded({ alg: 'RS256', kid: jwk.kid }) + '.' + encoded(payload);
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  };
  assert.equal((await validateIdToken(makeToken(claims), 'client', 'nonce', [jwk])).sub, 'user');
  await assert.rejects(validateIdToken(makeToken({ ...claims, nonce: 'other' }), 'client', 'nonce', [jwk]), { code: 'auth_failed' });
  await assert.rejects(validateIdToken(makeToken(claims).split('.').slice(0, 2).join('.') + '.AA', 'client', 'nonce', [jwk]), { code: 'auth_failed' });
});
