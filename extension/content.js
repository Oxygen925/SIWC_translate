(() => {
  if (globalThis.__siwcContent) return;
  globalThis.__siwcContent = true;
  let selectionJob = null,
    pageJob = null,
    pageState = null,
    selectionBox = null;
  let cache = new WeakMap();
  function newJobId() {
    return Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  }
  function cached(item, key) {
    const entry = cache.get(item.node);
    return entry?.key === key && entry.original === item.original
      ? entry.text
      : undefined;
  }
  function remember(item, key, text) {
    cache.set(item.node, { key, original: item.original, text });
  }
  async function send(m) {
    let response;
    try {
      response = await chrome.runtime.sendMessage(m);
    } catch {
      throw { message: "확장 연결이 종료되었습니다. 페이지를 새로고침해 주세요." };
    }
    if (!response?.ok)
      throw response?.error || { message: "연결이 끊겼습니다." };
    return response.data;
  }
  function cancel(job) {
    if (job) {
      job.stopped = true;
      send({ type: "cancel", job: job.id }).catch(() => {});
    }
  }
  function panel(dismissible = false) {
    const host = document.createElement("div");
    host.dataset.siwcUi = "";
    Object.assign(host.style, {
      position: "fixed",
      zIndex: "2147483647",
      right: "20px",
      top: "20px",
    });
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
        :host { all: initial; color-scheme: dark; }
        .box { font: 14px/1.5 system-ui, sans-serif; background: #181f2c; color: #edf2fa; width: 300px; padding: 16px; border-radius: 14px; box-shadow: 0 8px 36px #0007; border: 1px solid #37465b; }
        .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
        .title { font-weight: 700; font-size: 15px; }
        .body { white-space: pre-wrap; max-height: 40vh; overflow: auto; overflow-wrap: anywhere; }
        details { margin-top: 10px; color: #a9b8cd; font-size: 12px; }
        summary { cursor: pointer; }
        .actions { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
        button { font: inherit; border: 1px solid #37465b; background: #29364a; color: inherit; padding: 6px 11px; border-radius: 8px; cursor: pointer; }
        button:hover { background: #34445c; }
        .dismiss { line-height: 1; font-size: 18px; padding: 4px 7px; }
        a { color: #9fc7ff; }
        :focus-visible { outline: 2px solid #9fc7ff; outline-offset: 3px; }
      </style>
      <div class="box">
        <div class="header"><div class="title">SIWC 번역</div></div>
        <div class="body"></div>
        <div class="actions"></div>
      </div>`;
    if (dismissible) {
      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.className = "dismiss";
      dismiss.textContent = "×";
      dismiss.setAttribute("aria-label", "번역 팝업 닫기");
      dismiss.addEventListener("click", () => {
        host.style.display = "none";
      });
      root.querySelector(".header").append(dismiss);
    }
    document.documentElement.append(host);
    return {
      host,
      body: root.querySelector(".body"),
      actions: root.querySelector(".actions"),
    };
  }
  function button(box, label, fn) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = fn;
    box.actions.append(b);
    return b;
  }
  function errorText(e) {
    const map = {
      subscription_sharing_usage_limit_exceeded:
        "ChatGPT 사용량 한도에 도달했습니다.",
      subscription_sharing_user_not_eligible:
        "이 계정은 ChatGPT 플랜 사용 자격이 없습니다.",
      subscription_sharing_usage_unavailable:
        "ChatGPT 사용량 정보를 확인할 수 없습니다.",
      stream_interrupted: "연결이 중단되어 결과를 확인하지 못했습니다.",
      model_unavailable:
        "모델을 사용할 수 없습니다. 설정에서 다른 모델을 선택해 주세요.",
      host_disconnected: "로컬 프로그램을 설치하거나 다시 연결해 주세요.",
    };
    return map[e?.code] || e?.message || "번역 중 오류가 발생했습니다.";
  }
  function addUsage(box, e) {
    if (e?.code?.startsWith("subscription_sharing_")) {
      const a = document.createElement("a");
      a.href = "https://chatgpt.com/#settings/Usage";
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "사용량 관리";
      box.actions.append(a);
    }
  }
  function restore() {
    if (!pageState) return;
    for (const item of pageState.items) {
      if (
        item.applied !== null &&
        item.node.isConnected &&
        item.node.nodeValue === item.applied
      )
        item.node.nodeValue = item.original;
      if (item.applied !== null) item.savedTranslation = item.applied;
      item.applied = null;
    }
  }
  function addViewToggle(box, job) {
    const toggle = button(box, "원문 보기", () => {
      if (toggle.textContent === "원문 보기") {
        const wasRunning = job.running && !job.stopped;
        cancel(job);
        restore();
        toggle.textContent = "번역 보기";
        if (wasRunning && !box.actions.querySelector('[data-resume]')) {
          const resume = button(box, "남은 부분 번역", () => {
            toggle.click();
            startPage(pageState.config, true);
          });
          resume.dataset.resume = "";
        }
      } else {
        for (const item of pageState?.items || []) {
          if (item.savedTranslation !== undefined && item.node.isConnected &&
              item.node.nodeValue === item.original && eligible(item.node)) {
            item.node.nodeValue = item.savedTranslation;
            item.applied = item.savedTranslation;
          }
        }
        toggle.textContent = "원문 보기";
      }
    });
  }
  function editable(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return (
      document.designMode === "on" ||
      Boolean(
        el?.isContentEditable || el?.closest("input,textarea,select,option"),
      )
    );
  }
  function startSelection(config, clickedText) {
    cancel(selectionJob);
    selectionBox?.host.remove();
    const sel = getSelection();
    const text = sel?.toString().trim() || "";
    const box = (selectionBox = panel());
    if (sel?.rangeCount) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect.width || rect.height) {
        box.host.style.right = "auto";
        box.host.style.left =
          Math.max(8, Math.min(innerWidth - 330, rect.left)) + "px";
        box.host.style.top =
          Math.max(8, Math.min(innerHeight - 160, rect.bottom + 8)) + "px";
      }
    }
    const close = () => {
      cancel(selectionJob);
      box.host.remove();
    };
    button(box, "닫기", close);
    if (!text) {
      box.body.textContent = "번역할 글을 선택해 주세요.";
      return;
    }
    // Chromium may normalize whitespace in the context-menu selection.
    const normalized = (selection) => selection.trim().replace(/\s+/gu, " ");
    if (
      typeof clickedText === "string" &&
      normalized(clickedText) !== normalized(text)
    ) {
      box.body.textContent = "선택한 내용이 바뀌었습니다. 다시 선택해 주세요.";
      return;
    }
    if (
      editable(sel.anchorNode) ||
      editable(sel.focusNode) ||
      [
        ...document.querySelectorAll(
          'input,textarea,select,option,[contenteditable]:not([contenteditable="false"])',
        ),
      ].some((el) => {
        try {
          return sel.getRangeAt(0).intersectsNode(el);
        } catch {
          return false;
        }
      })
    ) {
      box.body.textContent =
        "입력란이나 편집 가능한 영역은 번역할 수 없습니다.";
      return;
    }
    if ([...text].length > 5000) {
      box.body.textContent =
        "선택 영역이 너무 깁니다. 5,000자 이하로 선택해 주세요.";
      return;
    }
    const job = (selectionJob = {
      id: newJobId(),
      stopped: false,
      url: location.href,
    });
    box.body.textContent = "번역 중…";
    send({
      type: "translate",
      job: job.id,
      mode: "selection",
      config,
      units: [{ id: "selection", text }],
    })
      .then((result) => {
        if (job.stopped || job.url !== location.href) return;
        box.body.textContent = result.units[0].text;
        button(box, "복사", async () => {
          try {
            await navigator.clipboard.writeText(result.units[0].text);
            box.body.textContent = result.units[0].text + "\n\n복사했습니다.";
          } catch {
            box.body.textContent =
              result.units[0].text +
              "\n\n복사하지 못했습니다. 텍스트를 직접 선택해 복사해 주세요.";
          }
        });
      })
      .catch((e) => {
        if (!job.stopped) {
          box.body.textContent = errorText(e);
          addUsage(box, e);
        }
      });
  }
  function eligible(node) {
    const el = node.parentElement;
    if (
      !el ||
      !node.isConnected ||
      editable(node) ||
      el.closest(
        'script,style,noscript,code,pre,kbd,samp,[hidden],[aria-hidden="true"],[data-siwc-ui]',
      )
    )
      return false;
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse" ||
        style.contentVisibility === "hidden" ||
        Number(style.opacity) === 0
      )
        return false;
    }
    // A text range also handles visible elements using display: contents.
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length > 0;
  }
  function unchanged(item) {
    return (
      item.node.nodeValue === (item.applied ?? item.original) &&
      eligible(item.node)
    );
  }
  function collect() {
    const out = [];
    const walker = document.createTreeWalker(
      document.body || document.documentElement,
      NodeFilter.SHOW_TEXT,
    );
    let n;
    while ((n = walker.nextNode())) {
      const el = n.parentElement;
      if (!n.nodeValue.trim() || !eligible(n)) continue;
      out.push({
        node: n,
        original: n.nodeValue,
        applied: null,
        block:
          el.closest(
            "p,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,nav,article,section,div",
          ) || el,
      });
    }
    return out.sort((a, b) => {
      const av = a.node.parentElement.getBoundingClientRect(),
        bv = b.node.parentElement.getBoundingClientRect();
      return (
        (av.bottom > 0 && av.top < innerHeight ? 0 : 1) -
        (bv.bottom > 0 && bv.top < innerHeight ? 0 : 1)
      );
    });
  }
  function configKey(c) {
    return JSON.stringify(c);
  }
  function startPage(config, continuation = false) {
    const key = configKey(config);
    if (pageState && pageState.key === key && !continuation) {
      const { host } = pageState.box;
      if (
        host.style.display === "none" ||
        (pageJob?.running && !pageJob.stopped)
      ) {
        host.style.removeProperty("display");
        return;
      }
    }
    cancel(pageJob);
    const started = performance.now();
    if (pageState && !continuation && pageState.key !== key) {
      restore();
      pageState.box.host.remove();
      pageState = null;
    }
    if (!pageState) {
      const items = collect();
      const box = panel(true);
      pageState = { items, box, key, index: 0, config };
    } else if (!continuation) {
      const newItems = collect().filter(
        (x) => !pageState.items.some((y) => y.node === x.node),
      );
      pageState.items.push(...newItems);
    }
    const state = pageState,
      box = state.box,
      job = (pageJob = {
        id: newJobId(),
        running: false,
        stopped: false,
        url: location.href,
      });
    const profile = {
      started,
      prepared: 0,
      requests: 0,
      waiting: 0,
      ended: null,
      timings: [],
    };
    box.body.parentElement.querySelector("details")?.remove();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "속도 정보";
    const metrics = document.createElement("div");
    details.append(summary, metrics);
    box.body.after(details);
    function updateProfile() {
      const total = (profile.ended ?? performance.now()) - profile.started;
      const seconds = (ms) => (ms / 1000).toFixed(2);
      metrics.textContent = `준비 ${seconds(profile.prepared)}초 · 요청 ${profile.requests}회 · 요청 대기 합계 ${seconds(profile.waiting)}초 · 총 ${seconds(total)}초`;
      for (const [index, entry] of profile.timings.entries()) {
        const line = document.createElement("div");
        const { timing, input, output } = entry;
        const counts = `입력 ${input}자 · 출력 ${output === null ? "미완료" : output + "자"}`;
        if (!timing) {
          line.textContent = `요청 ${index + 1} · ${counts} · 상세 시간 없음`;
          metrics.append(line);
          continue;
        }
        const first =
          timing.firstTextMs === null
            ? "없음"
            : seconds(timing.firstTextMs) + "초";
        line.textContent = `요청 ${index + 1} · ${counts} · 서버 응답 시작 ${seconds(timing.headersMs)}초 · 첫 번역 글자 ${first} · 요청 완료 ${seconds(timing.completeMs)}초`;
        metrics.append(line);
      }
    }
    async function measuredSend(message) {
      const requestStart = performance.now();
      profile.requests++;
      const entry = {
        input: message.units.reduce(
          (total, unit) => total + [...unit.text].length,
          0,
        ),
        output: null,
        timing: null,
      };
      profile.timings.push(entry);
      updateProfile();
      try {
        const result = await send(message);
        entry.output = result.units.reduce(
          (total, unit) => total + [...unit.text].length,
          0,
        );
        entry.timing = result.timing || null;
        return result;
      } finally {
        profile.waiting += performance.now() - requestStart;
        updateProfile();
      }
    }
    box.actions.replaceChildren();
    button(box, "취소", () => {
      cancel(job);
      box.body.textContent = "취소했습니다. 완료된 번역은 유지됩니다.";
      box.actions.replaceChildren();
      addViewToggle(box, job);
      button(box, "남은 부분 번역", () => startPage(config, true));
    });
    addViewToggle(box, job);
    let count = 0;
    const selected = [];
    const blocks = new Map();
    for (let i = state.index; i < state.items.length; i++) {
      const item = state.items[i];
      if (!unchanged(item)) {
        if (!selected.length) state.index = i + 1;
        continue;
      }
      const offset = item.offset || 0;
      const remaining = [...item.original].length - offset;
      if (count && remaining > 40000 - count) break;
      const portion = SiwcCore.planPortion(
        item.original,
        offset,
        40000 - count,
        4000,
      );
      if (!blocks.has(item.block)) blocks.set(item.block, "b" + blocks.size);
      selected.push({
        item,
        index: i,
        parts: portion.parts,
        next: portion.next,
        total: portion.total,
      });
      count += portion.next - offset;
      if (portion.next < portion.total) break;
    }
    if (!selected.length) {
      profile.prepared = performance.now() - started;
      profile.ended = performance.now();
      updateProfile();
      box.body.textContent = state.items.length
        ? "번역이 완료되었습니다."
        : "번역할 텍스트가 없습니다.";
      return;
    }
    const last = selected[selected.length - 1];
    profile.prepared = performance.now() - started;
    updateProfile();
    const partial =
      last.next < last.total || last.index < state.items.length - 1;
    box.body.textContent = partial
      ? "일부만 번역합니다. 완료 후 남은 부분을 이어서 번역할 수 있습니다."
      : "번역을 준비하고 있습니다.";
    job.running = true;
    (async () => {
      let done = 0;
      for (let k = 0; k < selected.length;) {
        if (job.stopped || job.url !== location.href) return;
        const first = selected[k];
        if (first.total > 40000) {
          const item = first.item;
          for (let j = 0; j < first.parts.length && unchanged(item); j++) {
            const unit = {
              id: "u" + first.index + "_" + (item.offset || 0),
              text: first.parts[j],
              blockId: blocks.get(item.block),
            };
            const result = await measuredSend({
              type: "translate",
              job: job.id,
              mode: "page",
              config,
              units: [unit],
            });
            if (job.stopped || job.url !== location.href) return;
            if (!unchanged(item)) break;
            item.translated = (item.translated || "") + result.units[0].text;
            item.offset = (item.offset || 0) + [...first.parts[j]].length;
            item.applied =
              item.translated +
              Array.from(item.original).slice(item.offset).join("");
            item.node.nodeValue = item.applied;
          }
          if (item.offset >= first.total || !unchanged(item))
            state.index = first.index + 1;
          else state.index = first.index;
          k++;
          done++;
          box.body.textContent = `번역 중 ${done} / ${selected.length} · 일부 번역`;
          continue;
        }
        const group = [];
        let size = 0;
        while (k < selected.length) {
          const e = selected[k],
            length = [...e.item.original].length;
          if (
            group.length &&
            (group.length >= 500 || size + length > 4000 || e.parts.length > 1)
          )
            break;
          group.push(e);
          size += length;
          k++;
          if (e.parts.length > 1) break;
        }
        const eligibleGroup = group.filter((entry) => unchanged(entry.item));
        const missing = eligibleGroup.filter(
          (e) => cached(e.item, state.key) === undefined,
        );
        if (missing.length) {
          if (eligibleGroup.length === 1 && eligibleGroup[0].parts.length > 1) {
            const entry = eligibleGroup[0],
              pieces = [];
            for (let j = 0; j < entry.parts.length; j++) {
              if (!unchanged(entry.item)) break;
              const unit = {
                id: "u" + entry.index + "_" + j,
                text: entry.parts[j],
                blockId: blocks.get(entry.item.block),
              };
              const result = await measuredSend({
                type: "translate",
                job: job.id,
                mode: "page",
                config,
                units: [unit],
              });
              if (job.stopped || job.url !== location.href) return;
              pieces.push(result.units[0].text);
            }
            if (pieces.length === entry.parts.length)
              remember(entry.item, state.key, pieces.join(""));
          } else {
            const batch = eligibleGroup.map((e) => ({
              id: "u" + e.index,
              text: e.item.original,
              blockId: blocks.get(e.item.block),
            }));
            const result = await measuredSend({
              type: "translate",
              job: job.id,
              mode: "page",
              config,
              units: batch,
            });
            if (job.stopped || job.url !== location.href) return;
            const byId = new Map(result.units.map((x) => [x.id, x.text]));
            for (const e of eligibleGroup)
              remember(e.item, state.key, byId.get("u" + e.index));
          }
        }
        for (const entry of group) {
          const item = entry.item,
            translated = cached(item, state.key);
          if (translated !== undefined && unchanged(item)) {
            item.node.nodeValue = translated;
            item.applied = translated;
          }
          state.index = entry.index + 1;
          done++;
        }
        box.body.textContent = `번역 중 ${done} / ${selected.length}${partial ? " · 일부 번역" : ""}`;
      }
      if (job.stopped || job.url !== location.href) return;
      box.body.textContent = partial
        ? "일부 번역이 완료되었습니다."
        : "번역이 완료되었습니다.";
      box.actions.replaceChildren();
      addViewToggle(box, job);
      if (partial) button(box, "남은 부분 번역", () => startPage(config, true));
    })()
      .catch((e) => {
        if (job.stopped || job.url !== location.href) return;
        box.body.textContent = errorText(e);
        box.actions.replaceChildren();
        button(box, "다시 시도", () => startPage(config, true));
        addViewToggle(box, job);
        addUsage(box, e);
      })
      .finally(() => {
        job.running = false;
        profile.ended = performance.now();
        updateProfile();
      });
  }
  let url = location.href;
  setInterval(() => {
    if (location.href !== url) {
      url = location.href;
      cancel(selectionJob);
      cancel(pageJob);
      restore();
      selectionBox?.host.remove();
      pageState?.box.host.remove();
      pageState = null;
      cache = new WeakMap();
    }
  }, 500);
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === "start" && (!m.url || m.url === location.href)) {
      if (m.mode === "selection") startSelection(m.config, m.selectionText);
      else startPage(m.config);
    }
  });
})();
