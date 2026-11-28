import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { AppError } from './errors.mjs';

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const CALLBACK = '/auth/callback';
const unusableRefresh = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired',
  'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);
const random = () => randomBytes(32).toString('base64url');

async function providerFetch(url, init = {}) {
  try {
    return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) });
  } catch {
    throw new AppError('network_error');
  }
}

async function tokenExchange(fields) {
  const response = await providerFetch(ISSUER + '/api/accounts/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ ...fields, resource: RESOURCE }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const code = body?.error?.code ?? body?.error;
    if (fields.grant_type === 'refresh_token' && unusableRefresh.has(code)) throw new AppError('auth_required');
    if (response.status >= 500) throw new AppError('service_error');
    throw new AppError('auth_failed');
  }
  if (!body || typeof body.access_token !== 'string' || !body.access_token ||
      body.token_type?.toLowerCase?.() !== 'bearer' ||
      !Number.isFinite(body.expires_in) || body.expires_in <= 0) throw new AppError('auth_failed');
  return body;
}

export async function validateIdToken(token, clientId, nonce, keys) {
  if (typeof token !== 'string' || token.length > 32000) throw new AppError('auth_failed');
  try {
    const [headerSegment, bodySegment, signature, extra] = token.split('.');
    if (!signature || extra !== undefined) throw new Error();
    const header = JSON.parse(Buffer.from(headerSegment, 'base64url'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error();
    if (!keys) {
      const response = await providerFetch(ISSUER + '/.well-known/jwks.json');
      if (!response.ok) throw new Error();
      keys = (await response.json()).keys;
    }
    const jwk = keys.find(key => key.kid === header.kid && key.kty === 'RSA' &&
      (!key.alg || key.alg === 'RS256') && (!key.use || key.use === 'sig'));
    if (!jwk || !verify('RSA-SHA256', Buffer.from(headerSegment + '.' + bodySegment),
      createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'))) throw new Error();
    const claims = JSON.parse(Buffer.from(bodySegment, 'base64url'));
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== ISSUER || !audience.includes(clientId) ||
        ((audience.length > 1 || claims.azp !== undefined) && claims.azp !== clientId) ||
        claims.nonce !== nonce || typeof claims.sub !== 'string' || !claims.sub ||
        !Number.isFinite(claims.exp) || claims.exp <= now ||
        (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 30))) throw new Error();
    return claims;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('auth_failed');
  }
}

function matchesState(got, state) {
  if (typeof got !== 'string') return false;
  const left = Buffer.from(got);
  const right = Buffer.from(state);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function authorize({ hostId, previous, openBrowser, exchange = tokenExchange, validate = validateIdToken }) {
  const state = random();
  const nonce = random();
  const verifier = random();
  let settled = false;
  let complete;
  const callback = new Promise(resolve => { complete = resolve; });
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const expectedHost = '127.0.0.1:' + server.address().port;
    const url = URL.parse(request.url, 'http://' + expectedHost);
    if (request.method !== 'GET' || request.headers.host !== expectedHost || url?.pathname !== CALLBACK) {
      response.writeHead(404).end();
      return;
    }
    if (settled || !matchesState(url.searchParams.get('state'), state)) {
      response.writeHead(400).end('유효한 로그인 콜백이 아닙니다.');
      return;
    }
    settled = true;
    response.end('응답을 받았습니다. 이 탭을 닫고 확장 설정에서 연결 결과를 확인하세요.');
    complete(url.searchParams);
  });

  let timer;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const redirect = 'http://127.0.0.1:' + server.address().port + CALLBACK;
    const url = new URL(ISSUER + '/api/accounts/authorize');
    url.search = new URLSearchParams({
      client_id: previous?.clientId ?? 'dynamic_agent_client',
      ...(previous ? {} : { agent_name_hint: 'SIWC Translate' }),
      ...(previous?.idToken ? { id_token_hint: previous.idToken } : {}),
      ...(previous && !previous.scopes?.includes(PLAN_SCOPE) ? { prompt: 'consent' } : {}),
      ext_agent_host_id: hostId,
      response_type: 'code',
      redirect_uri: redirect,
      scope: 'openid profile email offline_access resource.invoke ' + PLAN_SCOPE,
      resource: RESOURCE,
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    timer = setTimeout(() => complete(null), 5 * 60 * 1000);
    await openBrowser(url.href);
    const params = await callback;
    if (!params) throw new AppError('auth_timeout');
    if (params.get('error')) throw new AppError(params.get('error') === 'access_denied' ? 'auth_denied' : 'auth_failed');
    const code = params.get('code');
    const returnedId = params.get('client_id');
    const clientId = previous?.clientId ?? returnedId;
    if (!code || !clientId || clientId === 'dynamic_agent_client' || (returnedId && returnedId !== clientId))
      throw new AppError('auth_failed');
    const tokens = await exchange({
      grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirect,
    });
    const claims = await validate(tokens.id_token, clientId, nonce);
    if (previous && previous.subject !== claims.sub) throw new AppError('auth_failed');
    return { tokens, claims, clientId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('auth_failed');
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

export async function refresh(account) {
  return tokenExchange({ grant_type: 'refresh_token', client_id: account.clientId, refresh_token: account.refreshToken });
}

export async function revoke(account) {
  if (!account.refreshToken) return !account.accessToken;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await providerFetch(ISSUER + '/api/accounts/oauth/revoke', {
        method: 'POST',
        body: new URLSearchParams({
          client_id: account.clientId,
          token: account.refreshToken,
          token_type_hint: 'refresh_token',
        }),
      });
      if (response.ok) return true;
      if (response.status < 500) return false;
    } catch {
      // One bounded retry for a temporary failure.
    }
    if (!attempt) await new Promise(resolve => setTimeout(resolve, 500));
  }
  return false;
}
