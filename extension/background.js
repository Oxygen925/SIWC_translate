importScripts("core.js");
const HOST = "com.siwc.translate";
let port,
  pending = new Map(),
  jobs = new Map();
function connect() {
  if (port) return port;
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener((m) => {
    const p = pending.get(m.id);
    if (p) {
      pending.delete(m.id);
      m.ok
        ? p.resolve(m.data)
        : p.reject(
            m.error || { code: "host_error", message: "요청에 실패했습니다." },
          );
    }
  });
  port.onDisconnect.addListener(() => {
    port = null;
    for (const p of pending.values())
      p.reject({
        code: "host_disconnected",
        message:
          "로컬 프로그램에 연결할 수 없습니다. 설치 및 연결 상태를 확인하세요.",
      });
    pending.clear();
  });
  return port;
}
function call(type, data = {}, id = crypto.randomUUID()) {
  return new Promise((resolve, reject) => {
    try {
      pending.set(id, { resolve, reject });
      connect().postMessage({ ...data, id, type });
    } catch (e) {
      pending.delete(id);
      reject({
        code: "host_disconnected",
        message: "로컬 프로그램에 연결할 수 없습니다.",
      });
    }
  });
}
function stopAll() {
  for (const job of jobs.values()) {
    job.cancelled = true;
    if (job.id) call("cancel", { requestId: job.id }).catch(() => {});
  }
  jobs.clear();
}
async function settings(checkModel = true) {
  const s = await chrome.storage.local.get([
    "consent",
    "targetLanguage",
    "prompt",
    "models",
    "effort",
  ]);
  if (!s.consent)
    throw { code: "consent", message: "설정에서 전송 안내에 동의해 주세요." };
  const status = await call("status");
  if (!status.activeAccountId)
    throw {
      code: "not_signed_in",
      message: "설정에서 ChatGPT 계정을 연결해 주세요.",
    };
  if (!status.planEnabled)
    throw {
      code: "plan_not_enabled",
      message: "ChatGPT 플랜 사용 동의가 필요합니다.",
    };
  const selected = (s.models || {})[status.activeAccountId] || "gpt-6-luna";
  if (checkModel) {
    const catalog = await call("models", { accountId: status.activeAccountId });
    if (!catalog.models.some((x) => x.slug === selected))
      throw {
        code: "model_unavailable",
        message: "사용할 수 있는 번역 모델을 설정에서 선택해 주세요.",
      };
  }
  return {
    accountId: status.activeAccountId,
    model: selected,
    effort: s.effort || "medium",
    targetLanguage: (s.targetLanguage || "한국어").trim() || "한국어",
    prompt: s.prompt || "",
  };
}
async function launch(tabId, mode, selectionText, expectedUrl) {
  let documentId;
  try {
    const [targetDocument] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => location.href,
    });
    if (expectedUrl && targetDocument.result !== expectedUrl) {
      return { error: "페이지가 바뀌었습니다. 번역을 다시 실행해 주세요." };
    }
    documentId = targetDocument.documentId;
    const config = await settings();
    await chrome.scripting.executeScript({
      target: { tabId, documentIds: [documentId] },
      files: ["core.js", "content.js"],
    });
    await chrome.tabs.sendMessage(
      tabId,
      {
        type: "start",
        mode,
        config,
        selectionText,
        url: targetDocument.result,
      },
      { documentId },
    );
  } catch (e) {
    try {
      if (documentId) {
        await chrome.scripting.executeScript({
          target: { tabId, documentIds: [documentId] },
          files: ["notice.js"],
        });
        await chrome.tabs.sendMessage(
          tabId,
          {
            type: "notice",
            message: e.message || "이 페이지에서 번역을 시작할 수 없습니다.",
          },
          { documentId },
        );
      }
    } catch {}
    return { error: e.message || "이 페이지에서 번역할 수 없습니다." };
  }
  return { ok: true };
}
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "selection",
      title: "선택 영역 번역",
      contexts: ["selection"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
    chrome.contextMenus.create({
      id: "page",
      title: "이 페이지 번역",
      contexts: ["page"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id || info.frameId > 0) return;
  if (info.menuItemId === "selection" && info.selectionText) {
    launch(tab.id, "selection", info.selectionText, info.pageUrl);
  } else if (info.menuItemId === "page") {
    launch(tab.id, "page", undefined, info.pageUrl);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (
    area === "local" &&
    ["consent", "models", "effort", "targetLanguage", "prompt"].some(
      (k) => k in changes,
    )
  )
    stopAll();
});
chrome.runtime.onMessage.addListener((m, s, send) => {
  (async () => {
    if (s.id !== chrome.runtime.id || !m || typeof m !== "object")
      throw { message: "잘못된 발신자입니다." };
    const extensionPage =
      typeof s.url === "string" && s.url.startsWith(chrome.runtime.getURL(""));
    const content =
      !!s.tab?.id && s.frameId === 0 && /^https?:/.test(s.url || "");
    if (["launch", "host"].includes(m.type) && !extensionPage)
      throw { message: "잘못된 발신자입니다." };
    if (["translate", "cancel"].includes(m.type) && !content)
      throw { message: "잘못된 발신자입니다." };
    if (
      ["translate", "cancel"].includes(m.type) &&
      (typeof m.job !== "string" || m.job.length > 100)
    )
      throw { message: "잘못된 작업 ID입니다." };
    const jobKey = content
      ? `${s.tab.id}:${s.documentId || s.url}:${m.job}`
      : "";
    if (m.type === "launch") return launch(m.tabId, "page", undefined, m.url);
    if (m.type === "host") {
      if (
        !["status", "signIn", "signOut", "switchAccount", "models"].includes(
          m.action,
        )
      )
        throw { message: "지원하지 않는 요청입니다." };
      if (["signIn", "signOut", "switchAccount"].includes(m.action)) stopAll();
      const accountId = m.data?.accountId;
      return call(m.action, typeof accountId === "string" ? { accountId } : {});
    }
    if (m.type === "translate") {
      if (!s.tab?.id) throw { message: "잘못된 요청입니다." };
      if (
        !["selection", "page"].includes(m.mode) ||
        !Array.isArray(m.units) ||
        !m.units.length ||
        m.units.length > 500 ||
        m.units.some(
          (u) =>
            !u ||
            typeof u.id !== "string" ||
            typeof u.text !== "string" ||
            u.id.length > 200,
        ) ||
        m.units.reduce((n, u) => n + [...u.text].length, 0) >
          (m.mode === "selection" ? 5000 : 4000)
      )
        throw { message: "잘못된 번역 요청입니다." };
      const job = { id: null, cancelled: false };
      jobs.set(jobKey, job);
      try {
        const config = await settings(false);
        if (job.cancelled)
          throw { code: "cancelled", message: "취소되었습니다." };
        if (JSON.stringify(config) !== JSON.stringify(m.config))
          throw {
            code: "account_changed",
            message: "설정이 바뀌었습니다. 다시 시작해 주세요.",
          };
        job.id = crypto.randomUUID();
        const data = await call(
          "translate",
          { ...config, mode: m.mode, units: m.units },
          job.id,
        );
        if (job.cancelled)
          throw { code: "cancelled", message: "취소되었습니다." };
        if (!SiwcCore.validResult(m.units, data.units))
          throw {
            code: "invalid_translation",
            message: "번역 응답을 확인할 수 없습니다.",
          };
        return data;
      } finally {
        if (jobs.get(jobKey) === job) jobs.delete(jobKey);
      }
    }
    if (m.type === "cancel") {
      const job = jobs.get(jobKey);
      if (job) {
        job.cancelled = true;
        jobs.delete(jobKey);
        if (job.id) await call("cancel", { requestId: job.id }).catch(() => {});
      }
      return {};
    }
  })().then(
    (data) => send({ ok: true, data }),
    (error) => send({ ok: false, error }),
  );
  return true;
});
