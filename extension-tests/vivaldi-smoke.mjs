import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const extensionId = 'hdfbpcihmklpmgffmjdahiabadmkagei';
const extensionPath = fileURLToPath(new URL('../extension', import.meta.url));
const domOnly = process.argv[2] === '--dom';
const browser = domOnly
  ? process.argv[3] ?? join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe')
  : process.argv[2] ?? join(process.env.LOCALAPPDATA, 'Vivaldi', 'Application', 'vivaldi.exe');
const profile = await mkdtemp(join(tmpdir(), 'siwc-vivaldi-'));
const workerUrl = 'chrome-extension://' + extensionId + '/background.js';
const fixture = domOnly ? createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end('<p id="source">Hello <a href="/example">world</a>!</p><p id="second">Another paragraph.</p><p hidden>Hidden</p><p style="opacity:0">Transparent</p><textarea>Private</textarea>');
}) : null;
if (fixture) {
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
}
const fixtureUrl = fixture ? 'http://127.0.0.1:' + fixture.address().port + '/' : 'about:blank';
const processHandle = spawn(browser, [
  '--user-data-dir=' + profile,
  '--headless=new',
  '--remote-debugging-port=0',
  '--no-first-run',
  '--no-default-browser-check',
  ...(domOnly ? [] : ['--load-extension=' + extensionPath]),
  fixtureUrl,
], { windowsHide: true, stdio: 'ignore' });
processHandle.on('error', () => {});
let browserWs;
let workerWs;
let commandId = 0;

async function poll(predicate, description) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await predicate().catch(() => null);
    if (value) return value;
    await delay(200);
  }
  throw new Error('Timed out: ' + description);
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  return socket;
}

async function send(socket, method, params = {}) {
  const id = ++commandId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage);
      reject(new Error('CDP timeout: ' + method));
    }, method === 'Runtime.evaluate' ? 10000 : 2500);
    const onMessage = ({ data }) => {
      const response = JSON.parse(data);
      if (response.id !== id) return;
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      if (response.error) reject(new Error(response.error.message));
      else resolve(response.result);
    };
    socket.addEventListener('message', onMessage);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function runDomTest(targets) {
  const target = await poll(async () => (await targets()).find(tab => tab.url === fixtureUrl), 'Chrome fixture page');
  const socket = await connect(target.webSocketDebuggerUrl);
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send(socket, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  try {
    await poll(() => evaluate('document.querySelector("#source a") !== null'), 'fixture content loaded');
    const core = await readFile(join(extensionPath, 'core.js'), 'utf8');
    const content = await readFile(join(extensionPath, 'content.js'), 'utf8');
    await evaluate(`
      globalThis.requests = [];
      globalThis.panels = [];
      const realAttach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        const root = realAttach.call(this, options);
        if (this.hasAttribute('data-siwc-ui')) panels.push(root);
        return root;
      };
      globalThis.chrome.runtime = {
        onMessage: { addListener(listener) { globalThis.handleStart = listener; } },
        async sendMessage(message) {
          if (message.type === 'cancel') return {ok:true};
          requests.push(message);
          if (message.mode === 'page') await new Promise(resolve => { globalThis.finishPageRequest = resolve; });
          const phrases = {'Hello ': '안녕 ', 'world': '세상', '!': '!', 'Another paragraph.': '다른 문단.'};
          return {ok:true, data:{units:message.units.map(unit => ({id:unit.id, text:phrases[unit.text] ?? unit.text}))}};
        },
      };
    `);
    await evaluate(core);
    await evaluate(content);
    await evaluate(`
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('#source a'));
      getSelection().addRange(range);
      handleStart({type:'start', mode:'selection', config:{targetLanguage:'한국어'}, selectionText:'world'});
    `);
    await poll(() => evaluate('panels.at(-1)?.querySelector(".body").textContent === "세상"'), 'selection translation');
    assert.equal(await evaluate('getComputedStyle(panels.at(-1).querySelector(".box")).colorScheme'), 'dark');
    assert.deepEqual(await evaluate('requests.flatMap(message => message.units.map(unit => unit.text))'), ['world']);
    assert.equal(await evaluate('document.querySelector("#source").textContent'), 'Hello world!');
    await evaluate('panels.at(-1).querySelector("button").click(); requests.length = 0; handleStart({type:"start", mode:"page", config:{targetLanguage:"한국어"}})');
    assert.deepEqual(await evaluate('requests.map(message => message.units.map(unit => unit.text))'), [['Hello ', 'world', '!', 'Another paragraph.']]);
    assert.deepEqual(await evaluate('requests[0].units.map(unit => unit.blockId)'), ['b0', 'b0', 'b0', 'b1']);
    const dismiss = 'panels.at(-1).querySelector(\'[aria-label="번역 팝업 닫기"]\').click()';
    const displayed = 'getComputedStyle(panels.at(-1).host).display';
    await evaluate(dismiss);
    assert.equal(await evaluate(displayed), 'none');
    await evaluate('handleStart({type:"start", mode:"page", config:{targetLanguage:"한국어"}})');
    assert.notEqual(await evaluate(displayed), 'none');
    assert.equal(await evaluate('requests.length'), 1);
    await evaluate(dismiss);
    await evaluate('void finishPageRequest()');
    await poll(() => evaluate('document.querySelector("#source").textContent === "안녕 세상!"'), 'inline page translation');
    await poll(() => evaluate('panels.at(-1).querySelector("details div").textContent.includes("요청 1회")'), 'translation timing metrics');
    assert.match(await evaluate('panels.at(-1).querySelector("details div").textContent'), /입력 30자 · 출력 12자/);
    assert.equal(await evaluate('panels.at(-1).querySelector("details div").textContent.includes("Hello")'), false);
    assert.equal(await evaluate('document.querySelector("#second").textContent'), '다른 문단.');
    assert.equal(await evaluate(displayed), 'none');
    await evaluate('handleStart({type:"start", mode:"page", config:{targetLanguage:"한국어"}})');
    assert.notEqual(await evaluate(displayed), 'none');
    await evaluate(dismiss);
    assert.equal(await evaluate(displayed), 'none');
    assert.equal(await evaluate('document.querySelector("#source").textContent'), '안녕 세상!');
    await evaluate('handleStart({type:"start", mode:"page", config:{targetLanguage:"한국어"}})');
    assert.equal(await evaluate('requests.length'), 1);
    assert.equal(await evaluate('document.querySelector("#source a").getAttribute("href")'), '/example');
    await evaluate('[...panels.at(-1).querySelectorAll("button")].find(button => button.textContent === "원문 보기").click()');
    assert.equal(await evaluate('document.querySelector("#source").textContent'), 'Hello world!');
    assert.equal(await evaluate('panels.at(-1).host.isConnected'), true);
    await evaluate('[...panels.at(-1).querySelectorAll("button")].find(button => button.textContent === "번역 보기").click()');
    assert.equal(await evaluate('document.querySelector("#source").textContent'), '안녕 세상!');
    assert.equal(await evaluate('requests.length'), 1);
    await evaluate('[...panels.at(-1).querySelectorAll("button")].find(button => button.textContent === "원문 보기").click()');
    await evaluate(`
      requests.length = 0;
      const firstBatch = document.createElement('p');
      firstBatch.textContent = 'x'.repeat(4000);
      const late = document.createElement('p');
      late.textContent = 'Exclude this after it becomes hidden.';
      document.body.append(firstBatch, late);
      handleStart({type:"start", mode:"page", config:{targetLanguage:"한국어"}});
      late.style.opacity = 0;
      void finishPageRequest();
    `);
    await poll(() => evaluate('panels.at(-1)?.querySelector(".body").textContent.includes("완료")'), 'page translation with pending node hidden');
    assert.deepEqual(await evaluate('requests.map(message => message.units.map(unit => unit.text.length))'), [[4000]]);
    await evaluate(`
      chrome.runtime.sendMessage = () => { throw new Error('Extension context invalidated.'); };
      history.pushState({}, '', '/next');
    `);
    await new Promise(resolve => setTimeout(resolve, 650));
    await evaluate('handleStart({type:"start", mode:"page", config:{targetLanguage:"한국어"}})');
    await poll(() => evaluate('panels.at(-1)?.querySelector(".body").textContent.includes("페이지를 새로고침")'), 'invalidated extension notice');
    console.log('Browser DOM test passed: multi-paragraph batching, popup dismissal, and original restoration.');
  } finally {
    socket.close();
  }
}

async function runNativeTest(targets) {
  const worker = await poll(async () => (await targets()).find(tab => tab.type === 'service_worker' &&
    tab.url === workerUrl), 'extension service worker');
  workerWs = await connect(worker.webSocketDebuggerUrl);
  await poll(async () => {
    const identity = await send(workerWs, 'Runtime.evaluate', {
      expression: 'globalThis.chrome?.runtime?.id', returnByValue: true,
    });
    return identity.result.value === extensionId;
  }, 'extension worker JavaScript initialized');
  await poll(async () => {
    const menus = await send(workerWs, 'Runtime.evaluate', {
      expression: 'Promise.all(["selection", "page"].map(id => new Promise(resolve => chrome.contextMenus.update(id, {}, () => resolve(!chrome.runtime.lastError)))))',
      awaitPromise: true, returnByValue: true,
    });
    return menus.result.value?.every(Boolean);
  }, 'selection and page context menus registered');
  const direct = await send(workerWs, 'Runtime.evaluate', {
    expression: 'new Promise(resolve => { const port = chrome.runtime.connectNative("com.siwc.translate"); port.onDisconnect.addListener(() => resolve({ error: chrome.runtime.lastError?.message })); port.onMessage.addListener(result => { resolve(result); port.disconnect(); }); port.postMessage({id:"browser",type:"status"}); })',
    awaitPromise: true, returnByValue: true,
  });
  assert.equal(direct.result.value?.ok, true, JSON.stringify(direct.result.value));
  const { result } = await send(workerWs, 'Runtime.evaluate', {
    expression: 'call("status").then(data => ({ ok: true, data }), error => ({ ok: false, error }))',
    awaitPromise: true, returnByValue: true,
  });
  assert.equal(result.value?.ok, true);
  assert.equal(typeof result.value.data.planEnabled, 'boolean');
  assert.ok(Array.isArray(result.value.data.accounts));
  console.log('Vivaldi registered both context menus and the installed native host returned account status.');
}

try {
  const port = await poll(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim(), 'DevTools port');
  const endpoint = 'http://127.0.0.1:' + port;
  const getJson = path => fetch(endpoint + path, { signal: AbortSignal.timeout(2000) }).then(response => response.json());
  const version = await getJson('/json/version');
  browserWs = await connect(version.webSocketDebuggerUrl);
  const targets = () => getJson('/json/list');
  if (domOnly) await runDomTest(targets);
  else await runNativeTest(targets);
} finally {
  workerWs?.close();
  if (browserWs) {
    await send(browserWs, 'Browser.close').catch(() => {});
    browserWs.close();
  } else if (processHandle.exitCode === null) {
    processHandle.kill();
  }
  fixture?.close();
  fixture?.closeAllConnections();
}
