import { AppError } from './errors.mjs';
import { listModels, requestTranslation } from './translation.mjs';

const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;

function validateTranslation(request) {
  const { model, effort, targetLanguage, prompt, mode, units } = request;
  if (!text(model, 150) || !/^[a-z0-9._-]+$/i.test(model) ||
      !text(targetLanguage, 100) || !targetLanguage.trim() ||
      (effort !== undefined && !['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) ||
      (prompt !== undefined && (typeof prompt !== 'string' || prompt.length > 12000)) ||
      !['selection', 'page'].includes(mode) ||
      !Array.isArray(units) || !units.length || units.length > 1000) throw new AppError('invalid_request');

  let characters = 0;
  const ids = new Set();
  const clean = units.map(unit => {
    if (!unit || !text(unit.id, 120) || ids.has(unit.id) || !text(unit.text, 10000) ||
        (unit.blockId !== undefined && !text(unit.blockId, 120))) throw new AppError('invalid_request');
    ids.add(unit.id);
    characters += [...unit.text].length;
    return { id: unit.id, text: unit.text, ...(unit.blockId === undefined ? {} : { blockId: unit.blockId }) };
  });
  if (characters > (mode === 'page' ? 4000 : 5000)) throw new AppError('invalid_request');
  return { model, effort, targetLanguage, prompt, mode, units: clean };
}

export function createDispatcher(accounts) {
  const pending = new Map();
  let authPending = false;

  async function getPlan(request) {
    const status = await accounts.getStatus();
    if (!status.activeAccountId) throw new AppError('not_signed_in');
    if (request.accountId !== undefined && status.activeAccountId !== request.accountId) throw new AppError('account_changed');
    if (!status.planEnabled) throw new AppError('plan_not_enabled');
    return status.activeAccountId;
  }

  function abortAll() {
    for (const controller of pending.values()) controller.abort();
  }

  async function route(request) {
    const { id, type, accountId } = request;
    if (accountId !== undefined && !text(accountId, 120)) throw new AppError('invalid_request');
    switch (type) {
      case 'status':
        return accounts.getStatus();
      case 'signIn':
      case 'signOut':
      case 'switchAccount': {
        if (authPending) throw new AppError('auth_in_progress');
        authPending = true;
        try {
          if (type !== 'signIn') abortAll();
          return await accounts[type](accountId, abortAll);
        } finally {
          authPending = false;
        }
      }
      case 'models': {
        const active = await getPlan(request);
        return listModels(await accounts.access(active));
      }
      case 'translate': {
        const data = validateTranslation(request);
        const controller = new AbortController();
        if (pending.has(id)) throw new AppError('invalid_request');
        pending.set(id, controller);
        const deadline = AbortSignal.timeout(120000);
        const signal = AbortSignal.any([controller.signal, deadline]);
        try {
          const active = await getPlan(request);
          if (signal.aborted) throw new AppError('cancelled');
          const token = await accounts.access(active);
          if (signal.aborted) throw new AppError('cancelled');
          return await requestTranslation(token, data, signal);
        } catch (error) {
          if (controller.signal.aborted) throw new AppError('cancelled');
          if (deadline.aborted) throw new AppError('stream_interrupted');
          throw error;
        } finally {
          pending.delete(id);
        }
      }
      case 'cancel':
        pending.get(request.requestId)?.abort();
        return {};
      default:
        throw new AppError('invalid_request');
    }
  }

  return async function dispatch(request) {
    const id = text(request?.id, 120) ? request.id : null;
    try {
      if (!id) throw new AppError('invalid_request');
      return { id, ok: true, data: await route(request) };
    } catch (error) {
      const safe = error instanceof AppError ? error : new AppError('internal_error');
      return { id, ok: false, error: { code: safe.code, message: safe.message } };
    }
  };
}
