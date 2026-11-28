import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { AppError } from './errors.mjs';
import { authorize, refresh, revoke } from './oauth.mjs';

const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const canTranslate = account => Boolean((account?.accessToken || account?.refreshToken) && account?.scopes.includes(PLAN_SCOPE));
const scopesOf = scope => typeof scope === 'string' ? scope.split(/\s+/).filter(Boolean) : [];
const tokenKeys = ['accessToken', 'refreshToken', 'idToken', 'expiresAt'];
const get = (state, id) => state.accounts.find(account => account.id === (id ?? state.activeAccountId));

function forgetTokens(account) {
  for (const key of tokenKeys) delete account[key];
  account.scopes = [];
}

function applyTokens(account, tokens, wasRefresh = false) {
  account.accessToken = tokens.access_token;
  account.refreshToken = tokens.refresh_token ?? (wasRefresh ? account.refreshToken : undefined);
  if (!wasRefresh) account.idToken = tokens.id_token;
  account.expiresAt = Date.now() + 1000 * tokens.expires_in;
  account.scopes = tokens.scope === undefined && wasRefresh ? account.scopes : scopesOf(tokens.scope);
}

function publicStatus(state) {
  return {
    accounts: state.accounts.map(account => ({
      id: account.id,
      email: account.email,
      label: (account.email || 'ChatGPT') + ' · ' + account.id.slice(0, 6),
    })),
    activeAccountId: state.activeAccountId,
    planEnabled: canTranslate(get(state)),
  };
}

export function createAccounts(store, launcher) {
  async function openBrowser(url) {
    const child = spawn(launcher, ['--open', url], { windowsHide: true, stdio: 'ignore' });
    const [code] = await once(child, 'close');
    if (code !== 0) throw new AppError('auth_failed');
  }

  return {
    getStatus: () => store.withState(publicStatus),
    async signIn(accountId, beforeChange) {
      const registration = await store.withState(async (state, save) => {
        const previous = accountId ? get(state, accountId) : undefined;
        if (accountId && !previous) throw new AppError('account_changed');
        await save();
        return { hostId: state.hostId, previous };
      });
      const { tokens, claims, clientId } = await authorize({ ...registration, openBrowser });
      return store.withState(async (state, save) => {
        let account = state.accounts.find(entry => entry.clientId === clientId && entry.subject === claims.sub);
        if (!account) {
          account = { id: randomUUID(), clientId, subject: claims.sub };
          state.accounts.push(account);
        }
        account.email = typeof claims.email === 'string' ? claims.email : '';
        beforeChange();
        applyTokens(account, tokens);
        state.activeAccountId = account.id;
        await save();
        return publicStatus(state);
      });
    },
    switchAccount: (accountId) => store.withState(async (state, save) => {
      if (!accountId || !get(state, accountId)) throw new AppError('account_changed');
      state.activeAccountId = accountId;
      await save();
      return publicStatus(state);
    }),
    signOut: (accountId) => store.withState(async (state, save) => {
      const account = get(state, accountId);
      if (accountId && !account) throw new AppError('account_changed');
      if (!account) return publicStatus(state);
      const revoked = await revoke(account);
      forgetTokens(account);
      if (state.activeAccountId === account.id) state.activeAccountId = null;
      await save();
      return {
        ...publicStatus(state),
        ...(revoked ? {} : { warning: '원격 연결 해제를 확인하지 못했습니다. ChatGPT 설정에서 앱 연결을 해제할 수 있습니다.' }),
      };
    }),
    access: (accountId) => store.withState(async (state, save) => {
      const account = get(state, accountId);
      if (!account || state.activeAccountId !== accountId) throw new AppError('account_changed');
      if (!canTranslate(account)) throw new AppError('plan_not_enabled');
      if (account.accessToken && account.expiresAt > Date.now() + 60000) return account.accessToken;
      if (!account.refreshToken) throw new AppError('auth_required');
      try {
        const tokens = await refresh(account);
        applyTokens(account, tokens, true);
        await save();
      } catch (error) {
        if (error.code === 'auth_required') {
          forgetTokens(account);
          await save();
        }
        throw error;
      }
      if (!canTranslate(account)) throw new AppError('plan_not_enabled');
      return account.accessToken;
    }),
  };
}
