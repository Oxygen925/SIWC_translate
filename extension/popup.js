const message = document.querySelector("#message");
document.querySelector("#settings").onclick = () =>
  chrome.runtime.openOptionsPage();
document.querySelector("#translate").onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url || "")) {
    message.textContent = "HTTP 또는 HTTPS 웹페이지에서 사용할 수 있습니다.";
    return;
  }
  const r = await chrome.runtime.sendMessage({
    type: "launch",
    tabId: tab.id,
    url: tab.url,
  });
  if (r?.data?.error) message.textContent = r.data.error;
  else if (!r?.ok)
    message.textContent = r?.error?.message || "번역을 시작할 수 없습니다.";
  else window.close();
};
