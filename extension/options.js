const $ = (s) => document.querySelector(s);
let state = null;
let modelMap = {};
async function host(action, data = {}) {
  const r = await chrome.runtime.sendMessage({ type: "host", action, data });
  if (!r?.ok)
    throw r?.error || { message: "로컬 프로그램에 연결할 수 없습니다." };
  return r.data;
}
function option(value, label) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  return o;
}
async function refresh() {
  try {
    state = await host("status");
    const accounts = $("#accounts");
    accounts.replaceChildren();
    for (const a of state.accounts)
      accounts.append(option(a.id, a.label || a.email || a.id));
    if (state.activeAccountId) accounts.value = state.activeAccountId;
    else if (state.accounts.length) accounts.value = state.accounts[0].id;
    $("#status").textContent = state.activeAccountId
      ? state.planEnabled
        ? "연결됨 · ChatGPT 플랜 사용 중"
        : "연결됨 · 플랜 사용 동의가 필요합니다."
      : "연결된 계정이 없습니다.";
    $("#logout").disabled = !state.activeAccountId;
    $("#accounts").disabled = !state.accounts.length;
    $("#reconnect").disabled = !state.accounts.length;
    if (state.activeAccountId && state.planEnabled) {
      const model = $("#model");
      model.replaceChildren();
      let result;
      try {
        result = await host("models", { accountId: state.activeAccountId });
      } catch (error) {
        model.append(option("", "모델 목록을 불러오지 못했습니다"));
        $("#message").textContent =
          error.message || "모델 목록을 불러오지 못했습니다.";
        return;
      }
      model.append(option("", "모델을 선택하세요"));
      for (const m of result.models)
        model.append(option(m.slug, m.displayName || m.slug));
      const selected = modelMap[state.activeAccountId] || "gpt-6-luna";
      model.value = result.models.some((m) => m.slug === selected)
        ? selected
        : "";
      if (!model.value)
        $("#message").textContent =
          "저장된 모델을 사용할 수 없습니다. 목록에서 모델을 선택해 저장하세요.";
    } else
      $("#model").replaceChildren(
        option(
          "",
          state.activeAccountId
            ? "플랜 사용 동의 후 선택"
            : "계정 연결 후 선택",
        ),
      );
    if (state.warning)
      $("#message").textContent =
        typeof state.warning === "string"
          ? state.warning
          : state.warning.message ||
            "원격 연결 해제를 확인하지 못했습니다. ChatGPT 설정에서 확인하세요.";
  } catch (e) {
    $("#status").textContent =
      "로컬 프로그램에 연결할 수 없습니다. 설치 및 연결 상태를 확인하세요.";
    $("#message").textContent = e.message || "";
  }
}
(async () => {
  const s = await chrome.storage.local.get([
    "consent",
    "targetLanguage",
    "prompt",
    "models",
    "effort",
  ]);
  $("#consent").checked = !!s.consent;
  $("#language").value = s.targetLanguage || "한국어";
  $("#prompt").value = s.prompt || "";
  modelMap = s.models || {};
  $("#effort").value = s.effort || "medium";
  await refresh();
})();
$("#consent").onchange = () =>
  chrome.storage.local.set({ consent: $("#consent").checked });
$("#login").onclick = async () => {
  try {
    $("#login").disabled = true;
    $("#message").textContent = "브라우저에서 로그인과 동의를 완료해 주세요.";
    state = await host("signIn");
    $("#message").textContent = "";
    await refresh();
  } catch (e) {
    $("#message").textContent = e.message || "연결하지 못했습니다.";
  } finally {
    $("#login").disabled = false;
  }
};
$("#logout").onclick = async () => {
  try {
    const result = await host("signOut", { accountId: state.activeAccountId });
    await refresh();
    if (result.warning)
      $("#message").textContent =
        (typeof result.warning === "string"
          ? result.warning
          : result.warning.message || "원격 연결 해제를 확인하지 못했습니다.") +
        " ChatGPT 설정에서 연결 상태를 확인하세요.";
  } catch (e) {
    $("#message").textContent = e.message || "연결 해제에 실패했습니다.";
  }
};
$("#accounts").onchange = async () => {
  if (!state.activeAccountId) return;
  try {
    await host("switchAccount", { accountId: $("#accounts").value });
    await refresh();
  } catch (e) {
    $("#message").textContent = e.message || "계정을 변경하지 못했습니다.";
  }
};
$("#save").onclick = async () => {
  if (state?.activeAccountId && state.planEnabled && $("#model").value) {
    const value = $("#model").value;
    modelMap[state.activeAccountId] = value;
  }
  await chrome.storage.local.set({
    models: modelMap,
    effort: $("#effort").value,
    targetLanguage: $("#language").value.trim() || "한국어",
    prompt: $("#prompt").value.trim(),
  });
  $("#message").textContent = "설정을 저장했습니다.";
};
$("#reset").onclick = () => {
  $("#prompt").value = "";
  $("#message").textContent =
    "기본 지시로 복원했습니다. 저장을 눌러 적용하세요.";
};

$("#reconnect").onclick = async () => {
  const accountId = $("#accounts").value;
  if (!accountId) return;
  try {
    $("#reconnect").disabled = true;
    $("#message").textContent = "브라우저에서 로그인과 동의를 완료해 주세요.";
    await host("signIn", { accountId });
    $("#message").textContent = "";
    await refresh();
  } catch (e) {
    $("#message").textContent = e.message || "다시 연결하지 못했습니다.";
  } finally {
    $("#reconnect").disabled = false;
  }
};
