if (!globalThis.__siwcNotice) {
  globalThis.__siwcNotice = true;
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === "notice") {
      const d = document.createElement("div");
      d.textContent = "SIWC 번역: " + m.message;
      Object.assign(d.style, {
        position: "fixed",
        right: "20px",
        top: "20px",
        zIndex: "2147483647",
        background: "#181f2c",
        color: "#edf2fa",
        border: "1px solid #37465b",
        padding: "14px",
        borderRadius: "10px",
        font: "14px sans-serif",
        boxShadow: "0 4px 20px #0005",
      });
      document.documentElement.append(d);
      setTimeout(() => d.remove(), 6000);
    }
  });
}
