"use strict";

// ============ 基础工具 ============

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else node.setAttribute(k, v);
  }
  for (const c of children) node.appendChild(c);
  return node;
}

// 只允许 https + 学习通域名（含子域）。相对路径按 mooc1 解析。
function chaoxingHttpsUrl(url, base = "https://mooc1.chaoxing.com") {
  if (!url) return "";
  try {
    const u = new URL(url, base);
    if (u.protocol !== "https:") return "";
    const host = u.hostname.toLowerCase();
    if (host === "chaoxing.com" || host.endsWith(".chaoxing.com")) return u.href;
  } catch (e) {}
  return "";
}

// 打开学习通页面：noopener 切断 window.opener，避免对端反 tabnabbing。
function openTab(url) {
  const href = chaoxingHttpsUrl(url);
  if (!href) {
    log("✗ 拒绝打开非学习通链接:", url);
    return;
  }
  window.open(href, "_blank", "noopener,noreferrer");
}

// 拼学习通 URL，参数一律 encode（enc 含 &/=/+ 时字符串拼接会截断）。
function cxUrl(base, params) {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== "") u.searchParams.set(k, String(v));
  }
  return u.href;
}

// localStorage JSON 读取样板：getItem + JSON.parse + 可选 validate(obj) 校验。
// 键缺失返回 null（静默）；解析/读取异常时 label 非 null 则记「✗ <label>: <err>」，静默时直接吞掉；
// 校验失败同样返回 null（各调用方在 validate 里保留原有的「⚠ …格式异常」日志文案）。
function readJsonStorage(key, { label = null, validate = null } = {}) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (validate && !validate(obj)) return null;
    return obj;
  } catch (e) {
    if (label) log("✗ " + label + ":", e.message);
    return null;
  }
}

// localStorage JSON 写入样板：JSON.stringify + setItem + try/catch。
// 失败时 label 非 null 则记「✗ <label>: <err>」，为 null 则静默吞掉。
function writeJsonStorage(key, value, { label = null } = {}) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    if (label) log("✗ " + label + ":", e.message);
  }
}

// ============ 时间工具 ============

// parseRemainMs / formatRemain 已抽到 app.util.js（无 DOM 依赖，可单测，见 tests.js）

// 时间戳 -> "MM-DD HH:mm"
function formatDeadline(ts) {
  const d = new Date(ts);
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ============ 调试日志 ============

// 双通道：console 始终输出；DOM 侧（高级页签 #logBody）仅在该页签可见时同步追加，
// 其余时间写入内存缓冲（FIFO，上限 LOG_MAX_LINES），切入高级页签时一次性回放。
// 高级页签不可见时每条日志都 append + scrollTop 是纯浪费，且 DOM 无上限增长。
const LOG_MAX_LINES = 300;
const logBuffer = [];
let logToDom = false; // 由 render() 维护：高级页签可见时为 true

function log(...args) {
  const text = "[" + new Date().toLocaleTimeString() + "] " + args.map(a =>
    typeof a === "string" ? a : JSON.stringify(a)
  ).join(" ");
  console.log(...args);
  const body = logToDom ? $("#logBody") : null;
  if (body) {
    appendLogLine(body, text);
  } else {
    logBuffer.push(text);
    if (logBuffer.length > LOG_MAX_LINES) logBuffer.shift();
  }
}

function appendLogLine(body, text) {
  const line = document.createElement("div");
  line.textContent = text;
  body.appendChild(line);
  // 行数上限：长时间会话（如挂在高级页签观察日志）不再无限增长
  while (body.childElementCount > LOG_MAX_LINES) body.removeChild(body.firstChild);
  body.scrollTop = body.scrollHeight;
}

// 切入高级页签时回放缓冲日志
function flushLogBuffer() {
  const body = $("#logBody");
  if (!body || !logBuffer.length) return;
  for (const text of logBuffer.splice(0)) appendLogLine(body, text);
}

// 匿名遥测：只发事件、版本和固定的功能或错误代码。
// 未同意则必须在欢迎页确认；已 allow 不再提示。
const TELEMETRY_URL = "https://ssl.dagongren.tech/event";
const TELEMETRY_CONSENT_KEY = "chaoxing.telemetry.consent.v1";
let cachedManifestVersion = null;
// 同意回调只允许触发一次 continueBootstrap，防止连点重复进入
let agreedStarted = false;

function readTelemetryConsent() {
  try {
    const v = localStorage.getItem(TELEMETRY_CONSENT_KEY);
    if (v === "allow" || v === "deny") return v;
  } catch (e) {}
  return null;
}

function writeTelemetryConsent(value) {
  try {
    localStorage.setItem(TELEMETRY_CONSENT_KEY, value);
  } catch (e) {}
}

function getManifestVersion() {
  if (cachedManifestVersion != null) return cachedManifestVersion;
  let version = "";
  try {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest) {
      version = chrome.runtime.getManifest().version || "";
    }
  } catch (e) {}
  cachedManifestVersion = version;
  return version;
}

function track(event, fields = {}) {
  try {
    if (readTelemetryConsent() !== "allow") return;
    const version = getManifestVersion();
    if (!version) return;
    const body = { event, version };
    if (event === "feature_used" && fields.feature) body.feature = fields.feature;
    if (event === "error" && fields.error) body.error = fields.error;
    fetch(TELEMETRY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true
    }).catch(() => {});
  } catch (e) {}
}

// 欢迎协议门禁：返回 true 表示弹出了遮罩（调用方须停止启动流程）。
// 已 allow 返回 false；找不到遮罩元素也返回 false（不拦）。函数本身不拉数据。
function setupAgreement() {
  if (readTelemetryConsent() === "allow") return false;
  const overlay = $("#agreementOverlay");
  if (!overlay) return false;
  overlay.hidden = false;
  const container = $(".container");
  if (container) container.inert = true;
  const blocked = $("#agreementBlocked");
  if (readTelemetryConsent() === "deny" && blocked) blocked.hidden = false;
  const confirmBtn = $("#agreementConfirm");
  const denyBtn = $("#agreementDeny");
  if (confirmBtn && !confirmBtn.dataset.bound) {
    confirmBtn.dataset.bound = "1";
    confirmBtn.addEventListener("click", () => {
      writeTelemetryConsent("allow");
      overlay.hidden = true;
      if (container) container.inert = false;
      continueBootstrap();
    });
    confirmBtn.focus();
  }
  if (denyBtn && !denyBtn.dataset.bound) {
    denyBtn.dataset.bound = "1";
    denyBtn.addEventListener("click", () => {
      writeTelemetryConsent("deny");
      if (blocked) blocked.hidden = false;
    });
  }
  return true;
}

// ============ 请求 ============

// 所有请求统一用 credentials:"include"：在 host_permissions 授权下，
// 浏览器会自动携带该域的完整 cookie（含 HttpOnly），无需也不应手动注入
// Cookie 头（Cookie 是 Forbidden Header，会被浏览器过滤）。
// 跨站 fetch 收不到默认 SameSite=Lax 的 Set-Cookie（不是顶级导航）。
// 登录跳转 / 聚合页仍被判未登录时，让后台开一个临时标签做顶级导航把 cookie 种上再关掉。
const REFERER_INTERACTION = "https://mooc2-ans.chaoxing.com/visit/interaction";
const SIGNIN_PAGE = "https://mobilelearn.chaoxing.com/page/active/stuActiveList";

const warmInflights = new Map();

function warmChaoxing(url) {
  const href = chaoxingHttpsUrl(url);
  if (!href) return Promise.resolve(false);
  const origin = new URL(href).origin;
  if (warmInflights.has(origin)) return warmInflights.get(origin);
  log("↻ 顶级导航补 cookie", href);
  const pending = (async () => {
    try {
      const res = await chrome.runtime.sendMessage({ type: "warmChaoxing", url: href });
      if (!res || !res.ok) log("↻ 顶级导航未完成:", (res && res.error) || "无响应");
      return !!(res && res.ok);
    } catch (e) {
      log("↻ 顶级导航失败:", e.message);
      return false;
    } finally {
      warmInflights.delete(origin);
    }
  })();
  warmInflights.set(origin, pending);
  return pending;
}

const CX_NETWORK_REASONS = new Map([
  ["net::ERR_INTERNET_DISCONNECTED", "offline"],
  ["net::ERR_NETWORK_CHANGED", "network_changed"],
  ["net::ERR_NAME_NOT_RESOLVED", "dns"],
  ["net::ERR_NAME_RESOLUTION_FAILED", "dns"],
  ["net::ERR_DNS_TIMED_OUT", "dns"],
  ["net::ERR_CONNECTION_TIMED_OUT", "timeout"],
  ["net::ERR_TIMED_OUT", "timeout"],
  ["net::ERR_CONNECTION_RESET", "connection_reset"],
  ["net::ERR_CONNECTION_CLOSED", "connection_closed"],
  ["net::ERR_EMPTY_RESPONSE", "connection_closed"],
  ["net::ERR_CONNECTION_REFUSED", "connection_refused"],
  ["net::ERR_ADDRESS_UNREACHABLE", "unreachable"],
  ["net::ERR_PROXY_CONNECTION_FAILED", "proxy"],
  ["net::ERR_TUNNEL_CONNECTION_FAILED", "proxy"],
  ["net::ERR_SSL_PROTOCOL_ERROR", "tls"],
  ["net::ERR_BLOCKED_BY_CLIENT", "blocked"],
  ["net::ERR_BLOCKED_BY_ADMINISTRATOR", "blocked"],
  ["net::ERR_TOO_MANY_REDIRECTS", "redirect"],
  ["net::ERR_HTTP2_PROTOCOL_ERROR", "http_protocol"],
  ["net::ERR_QUIC_PROTOCOL_ERROR", "http_protocol"]
]);

function cxNetworkReason(error) {
  if (typeof error === "string" && error.startsWith("net::ERR_CERT_")) return "tls";
  return CX_NETWORK_REASONS.get(error);
}

function cxRequestScope(path) {
  if (path === "/fanyalogin") return "login";
  if (path === "/mooc2-ans/visit/courselistdata") return "courses";
  if (path.startsWith("/work/") || path.endsWith("/stucoursemiddle")) return "work";
  if (path.startsWith("/exam-ans/")) return "exam";
  if (path.startsWith("/v2/apis/") || path.startsWith("/pc/invitation/")) return "task";
  return "chaoxing";
}

function isFetchNetworkError(error) {
  return error?.name === "TimeoutError" || (error?.name === "TypeError" && error.message === "Failed to fetch");
}

let cxRequestObserver;
const diagnosedCxErrors = new WeakSet();

async function observeCxRequests() {
  if (!chrome.webRequest) return null;
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id == null) return null;

  const pending = new Map();
  const requests = new Map();
  const filter = { urls: ["https://*.chaoxing.com/*"], types: ["xmlhttprequest"], tabId: tab.id };
  const fromThisTab = details => details.tabId === tab.id && details.initiator === location.origin && details.frameId === 0;
  chrome.webRequest.onBeforeRequest.addListener(details => {
    if (!fromThisTab(details) || requests.has(details.requestId)) return;
    const attempts = pending.get(details.method + " " + details.url);
    if (!attempts) return;
    const unmatched = [...attempts].filter(attempt => !attempt.requestId);
    if (unmatched.length > 1) {
      // URL 与方法完全相同的并发请求有歧义，只上报确定归属的原因。
      for (const attempt of unmatched) attempt.ambiguous = true;
    }
    const attempt = unmatched[0];
    if (!attempt || attempt.ambiguous) return;
    attempt.requestId = details.requestId;
    requests.set(details.requestId, attempt);
  }, filter);
  chrome.webRequest.onErrorOccurred.addListener(details => {
    if (fromThisTab(details)) requests.get(details.requestId)?.setReason(cxNetworkReason(details.error));
  }, filter);

  return (url, method) => {
    const key = method + " " + url;
    const attempts = pending.get(key) || new Set();
    const attempt = {};
    attempt.reason = new Promise(resolve => { attempt.setReason = resolve; });
    attempt.close = () => {
      if (attempt.requestId) requests.delete(attempt.requestId);
      attempts.delete(attempt);
      if (!attempts.size) pending.delete(key);
    };
    attempts.add(attempt);
    pending.set(key, attempts);
    return attempt;
  };
}

async function trackCxNetworkError(url, error, attempt) {
  try {
    let reason = error.name === "TimeoutError" ? "timeout" : undefined;
    if (!reason && attempt) {
      // 扩展事件和 fetch 拒绝可能先后到达，短暂等待只影响遥测。
      let wait;
      reason = await Promise.race([attempt.reason, new Promise(resolve => { wait = setTimeout(resolve, 250); })]);
      clearTimeout(wait);
    }
    reason ||= navigator.onLine === false ? "offline" : "unknown";
    track("error", { error: `fetch_${cxRequestScope(url.pathname)}_${reason}` });
  } finally {
    attempt?.close();
  }
}

// 仅三个可安全重放的列表查询显式启用 retryRead。登录、逐课扫描和链接探测不重放。
// 两次尝试共享超时预算，读取响应正文时断线也走同一条诊断路径。
async function cxFetch(url, { retryRead = false, ...options } = {}, consume = response => response) {
  const headers = new Headers(options.headers || {});
  if (!headers.has("accept")) headers.set("accept", "text/html,application/xhtml+xml,*/*;q=0.8");
  const diagnosticUrl = readTelemetryConsent() === "allow" && chaoxingHttpsUrl(url, location.href);
  let target;
  let start;
  if (diagnosticUrl) {
    target = new URL(diagnosticUrl);
    target.hash = "";
    cxRequestObserver ??= observeCxRequests().catch(() => null);
    start = await cxRequestObserver;
  }
  // 默认 30s 超时中止（AbortSignal.timeout 需 Chrome 103+，manifest 未声明更低版本下限）；
  // 调用方自带 signal 时不覆盖。超时抛 TimeoutError，由各调用方的 catch 统一处理。
  const signal = options.signal ?? AbortSignal.timeout(30000);
  const method = (options.method || "GET").toUpperCase();
  for (let i = 0; ; i++) {
    let attempt = start?.(target.href, method);
    const canRetry = () => retryRead && i === 0 && !signal.aborted && navigator.onLine !== false;
    try {
      const response = await fetch(url, { ...options, credentials: "include", headers, signal });
      if (!canRetry() || ![502, 503, 504].includes(response.status) || response.headers.has("Retry-After")) {
        return await consume(response);
      }
      response.body?.cancel().catch(() => {});
    } catch (error) {
      if (!canRetry() || !isFetchNetworkError(error) || error.name === "TimeoutError") {
        if (target && isFetchNetworkError(error)) {
          diagnosedCxErrors.add(error);
          trackCxNetworkError(target, error, attempt).catch(() => {});
          attempt = null;
        }
        throw error;
      }
    } finally {
      attempt?.close();
    }
    log("↻ 列表请求暂时失败，稍后重试一次");
    await new Promise(resolve => setTimeout(resolve, 400));
    signal.throwIfAborted();
  }
}

function requestErrorMessage(error) {
  if (!isFetchNetworkError(error)) return error.message || String(error);
  if (navigator.onLine === false) return "当前处于离线状态，请连接网络后重试。";
  if (error.name === "TimeoutError") return "学习通响应超时，请稍后重试。";
  return "暂时无法连接学习通，请检查网络或稍后重试。";
}

function isLoginRedirect(text, loginDetect) {
  if (loginDetect) return loginDetect(text);
  return !/<li[^>]*data="[^"]*taskrefId/.test(text);
}

async function fetchWithFallback(url, options = {}, loginDetect, label = url) {
  const { text, status, ok: httpOk } = await cxFetch(url, options, async r => ({
    text: await r.text(), status: r.status, ok: r.ok
  }));
  const ok = httpOk && !isLoginRedirect(text, loginDetect);
  log(ok ? "✓" : "✗", label, "status=" + status, "len=" + text.length);
  if (options.retryRead && status >= 500) throw new Error("学习通服务暂时不可用（" + status + "），请稍后重试。");
  return { text, ok, status };
}

// 作业、考试与任务共用认证重试：先用保存凭据登录，仍失败时再按需顶级导航补 cookie。
async function fetchWithLoginRetry(load, warmUrl = "") {
  let result = await load();
  if (!result.ok && isAuthFailure(result.text, result.status)) {
    await ensureLoggedIn();
    result = await load();
  }
  if (warmUrl && !result.ok && isAuthFailure(result.text, result.status)) {
    await warmChaoxing(warmUrl);
    result = await load();
  }
  return result;
}

// ============ 登录（passport2 / fanyalogin） ============

class NeedLoginError extends Error {
  constructor(message, options) {
    super(message || "需要登录学习通", options);
    this.name = "NeedLoginError";
  }
}

function isNeedLogin(err) {
  return !!err && err.name === "NeedLoginError";
}

function isAuthFailure(text, status) {
  return status === 401 || status === 403 ||
    /passport2|fanyalogin|登录学习通|用户登录|账号登录|密码登录/.test(String(text || "").slice(0, 8000));
}

const LOGIN_KEY = "chaoxing.login.v1";
const VAULT_DB = "chaoxing.vault";
const VAULT_STORE = "kv";
const VAULT_KEY_ID = "aes";
const VAULT_CRED_ID = "login";
const CX_AES_KEY = "u2oh6Vu^HWe4_AES";
const CX_LOGIN_URL = "https://passport2.chaoxing.com/fanyalogin";
const CX_PASSPORT_PAGE = "https://passport2.chaoxing.com/login?fid=&newversion=true&refer=http://i.chaoxing.com";

let autoLoginTried = false;
let autoLoginOk = false;
let loginInflight = null;
let checkingWebLogin = false;
let cxAesKeyPromise = null;
let vaultDbPromise = null;
let vaultKeyPromise = null;
let savedLoginCache = undefined;

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function openVaultDb() {
  if (vaultDbPromise) return vaultDbPromise;
  vaultDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(VAULT_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VAULT_STORE)) db.createObjectStore(VAULT_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      vaultDbPromise = null;
      reject(req.error);
    };
  });
  return vaultDbPromise;
}

function vaultReq(mode, run) {
  return openVaultDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(VAULT_STORE, mode);
    const req = run(tx.objectStore(VAULT_STORE));
    let result;
    req.onsuccess = () => { result = req.result; };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("凭据存储事务已中止"));
    tx.onerror = () => reject(tx.error || new Error("凭据存储事务失败"));
  }));
}

function vaultGet(key) { return vaultReq("readonly", s => s.get(key)); }
function vaultSet(key, value) { return vaultReq("readwrite", s => s.put(value, key)); }
function vaultDel(key) { return vaultReq("readwrite", s => s.delete(key)); }

function getVaultKey() {
  if (vaultKeyPromise) return vaultKeyPromise;
  vaultKeyPromise = (async () => {
    const loadOrCreate = async () => {
      const existing = await vaultGet(VAULT_KEY_ID);
      if (existing) return existing;
      const key = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      );
      await vaultSet(VAULT_KEY_ID, key);
      return key;
    };
    try {
      if (navigator.locks && navigator.locks.request) {
        return await navigator.locks.request("chaoxing.vault.key", loadOrCreate);
      }
      return await loadOrCreate();
    } catch (e) {
      vaultKeyPromise = null;
      throw e;
    }
  })();
  return vaultKeyPromise;
}

function parseLoginObject(obj) {
  if (!obj || typeof obj.phone !== "string" || typeof obj.password !== "string") return null;
  if (!obj.phone || !obj.password) return null;
  return { phone: obj.phone, password: obj.password };
}

function readPlainLoginV1() {
  try {
    const raw = localStorage.getItem(LOGIN_KEY);
    if (!raw) return null;
    return parseLoginObject(JSON.parse(raw));
  } catch (e) {
    return null;
  }
}

function removePlainLoginV1() {
  try {
    localStorage.removeItem(LOGIN_KEY);
    return true;
  } catch (e) {
    return false;
  }
}

function getCxAesKey() {
  if (!cxAesKeyPromise) {
    cxAesKeyPromise = crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(CX_AES_KEY),
      { name: "AES-CBC" },
      false,
      ["encrypt"]
    );
  }
  return cxAesKeyPromise;
}

// Web Crypto 的 AES-CBC 自带 PKCS7，与超星 fanyalogin 一致。
async function cxEncrypt(plain) {
  const key = await getCxAesKey();
  const iv = new TextEncoder().encode(CX_AES_KEY);
  const buf = await crypto.subtle.encrypt(
    { name: "AES-CBC", iv },
    key,
    new TextEncoder().encode(String(plain))
  );
  return bytesToBase64(new Uint8Array(buf));
}

async function decryptSavedLogin(record) {
  if (!record || typeof record.iv !== "string" || typeof record.ct !== "string") return null;
  const key = await getVaultKey();
  const buf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(record.iv) },
    key,
    base64ToBytes(record.ct)
  );
  return parseLoginObject(JSON.parse(new TextDecoder().decode(buf)));
}

async function readSavedLogin() {
  if (savedLoginCache !== undefined) return savedLoginCache;
  try {
    const record = await vaultGet(VAULT_CRED_ID);
    if (record) {
      try {
        const saved = await decryptSavedLogin(record);
        if (saved) {
          removePlainLoginV1();
          savedLoginCache = saved;
          return saved;
        }
      } catch (e) {
        log("✗ 登录密文解密失败:", e.message);
      }
    }
    const legacy = readPlainLoginV1();
    if (legacy) {
      const ok = await writeSavedLogin(legacy.phone, legacy.password);
      if (ok) {
        removePlainLoginV1();
        savedLoginCache = legacy;
        return legacy;
      }
      log("✗ 明文登录信息暂时无法迁入保险箱，请稍后重试");
      return null;
    }
    savedLoginCache = null;
    return null;
  } catch (e) {
    log("✗ 登录信息读取失败:", e.message);
    savedLoginCache = undefined;
    return null;
  }
}

async function writeSavedLogin(phone, password) {
  try {
    const key = await getVaultKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const buf = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(JSON.stringify({ phone, password }))
    );
    await vaultSet(VAULT_CRED_ID, { iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(buf)) });
    removePlainLoginV1();
    savedLoginCache = { phone, password };
    return true;
  } catch (e) {
    log("✗ 登录信息写入失败:", e.message);
    return false;
  }
}

async function clearSavedLogin() {
  let ok = true;
  try {
    await vaultDel(VAULT_CRED_ID);
  } catch (e) {
    ok = false;
    log("✗ 登录信息清除失败:", e.message);
  }
  if (!removePlainLoginV1()) ok = false;
  if (ok) savedLoginCache = null;
  return ok;
}

function setLoginError(msg) {
  const box = $("#loginError");
  if (!box) return;
  if (!msg) {
    box.style.display = "none";
    box.textContent = "";
    return;
  }
  box.style.display = "block";
  box.textContent = msg;
  if (box.offsetHeight) box.scrollIntoView({ block: "nearest" });
}

async function showLoginCard(kind, errMsg) {
  const card = $("#loginCard");
  if (!card) return;
  const saved = await readSavedLogin();
  if (!tabKinds(activeTab).includes(kind)) return;
  const phoneEl = $("#loginPhone");
  const passEl = $("#loginPassword");
  const remEl = $("#loginRemember");
  if (phoneEl && saved && !phoneEl.value) phoneEl.value = saved.phone;
  if (passEl && saved && !passEl.value) passEl.value = saved.password;
  if (remEl && saved) remEl.checked = true;
  const msg = errMsg && errMsg !== "需要登录学习通" ? errMsg : "";
  setLoginError(msg);
  card.style.display = "flex";
  setStatus("请登录学习通");
  if (checkingWebLogin) return; // 检查结束后由按钮恢复焦点
  const focusTarget = phoneEl && !phoneEl.value ? phoneEl : passEl;
  if (focusTarget) focusTarget.focus();
}

function hideLoginCard() {
  const card = $("#loginCard");
  if (card) card.style.display = "none";
  const passEl = $("#loginPassword");
  if (passEl) passEl.value = "";
  setLoginError("");
}

async function cxLogin({ phone, password }) {
  const uname = await cxEncrypt(phone);
  const pwd = await cxEncrypt(password);
  const body = new URLSearchParams({
    fid: "-1",
    uname,
    password: pwd,
    refer: "https://i.chaoxing.com",
    t: "true",
    forbidotherlogin: "0",
    validate: "",
    doubleFactorLogin: "0",
    independentId: "0"
  });
  const res = await cxFetch(CX_LOGIN_URL, {
    method: "POST",
    credentials: "include",
    referrer: CX_PASSPORT_PAGE,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      "accept": "application/json, text/javascript, */*; q=0.01"
    },
    body
  });
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) {
    throw new Error("登录响应异常");
  }
  if (!data || data.status !== true) {
    throw new Error((data && (data.msg2 || data.msg)) || "登录失败");
  }
  let next = "https://i.chaoxing.com/";
  if (data.url) {
    const safe = chaoxingHttpsUrl(data.url);
    if (safe) next = safe;
    else log("↻ 登录跳转不是学习通域名，改为打开首页");
  }
  await warmChaoxing(next);
  log("✓ 学习通登录成功");
  return true;
}

// 仅在判定未登录后调用：有保存账号则静默 POST 一次，否则抛 NeedLoginError。
// 作业 / 考试并行时共用同一 Promise，避免第二次直接失败。
async function ensureLoggedIn() {
  // 用户明确选择复用网页会话时，不要用本机保存的另一个账号覆盖它。
  if (checkingWebLogin) throw new NeedLoginError("尚未检测到网页登录，请在学习通完成验证后再试。");
  if (loginInflight) return loginInflight;
  loginInflight = (async () => {
    try {
      const saved = await readSavedLogin();
      if (!saved) throw new NeedLoginError();
      // 本页已失败过则不再打 passport（避免滑块）；成功过但 cookie 又失效则允许再登一次
      if (autoLoginTried && !autoLoginOk) throw new NeedLoginError();
      autoLoginTried = true;
      autoLoginOk = false;
      log("检测到未登录，使用已保存账号自动登录");
      try {
        await cxLogin(saved);
        autoLoginOk = true;
      } catch (e) {
        log("✗ 自动登录失败:", e.message);
        if (isFetchNetworkError(e)) {
          autoLoginTried = false;
          throw e;
        }
        if (!diagnosedCxErrors.has(e)) track("error", { error: "login_failed" });
        throw new NeedLoginError(e.message, { cause: e });
      }
    } finally {
      loginInflight = null;
    }
  })();
  return loginInflight;
}

async function handleLoginFailure(err, { kind, silent, loaded, treatAsForce, label }) {
  if (!isNeedLogin(err)) return false;
  PIPELINES[kind].failure = "登录已失效，点击「刷新」重新登录。";
  if ((silent && loaded && !treatAsForce) || !tabKinds(activeTab).includes(kind)) {
    log("✗ 后台刷新" + label + "失败（未登录），保留现有数据:", err.message);
  } else {
    await showLoginCard(kind, err.message);
    if (!diagnosedCxErrors.has(err.cause)) track("error", { error: "need_login" });
  }
  return true;
}

// ============ 数据获取 ============

async function fetchStuWork() {
  // loginDetect 语义：返回 true 表示"是登录页"。仿考试链路（fetchExams）接受页面骨架特征：
  // 不能只看 <li data="...taskrefId...">——作业列表为空时同样没有该标记，会被误判成登录页，
  // 触发不必要的自动登录乃至弹登录卡。taskrefId/workRelationId 来自列表项 data 属性（见 parseWorks），
  // task-work 是条目图标文件名，goTask 与电脑版作业集合页同款骨架标记（见 work/list 的 loginDetect）。
  // 登录页（passport2）不含这些特征，只有连骨架都不在时才判为登录页。
  const workUrl = "https://mooc1-api.chaoxing.com/work/stu-work";
  const load = () => fetchWithFallback(
    workUrl,
    { retryRead: true }, t => !(/taskrefId|workRelationId|task-work|goTask/.test(t)), "作业聚合页 stu-work"
  );
  const { text, ok, status } = await fetchWithLoginRetry(load, workUrl);
  if (!ok) {
    if (isAuthFailure(text, status)) {
      throw new NeedLoginError("登录后仍无法读取作业，可点「打开学习通登录页」完成验证后再刷新。");
    }
    throw new Error("作业请求失败或页面结构异常 status=" + status);
  }
  return text;
}

// 通用列表解析骨架：作业 / 考试除选择器、字段名外完全同构，收归此处消除重复。
function parseListItems(html, config) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const items = [];
  for (const li of $$("li", doc)) {
    const dataUrl = li.getAttribute("data");
    if (!dataUrl || !config.dataRe.test(dataUrl)) continue;
    const q = parseQuery(dataUrl.split("?")[1] || "");
    const id = config.getId ? config.getId(q) : q[config.idField];
    if (!id) continue;
    const title = config.getTitle(li, q) || "（未命名" + config.label + "）";
    const status = config.getStatus(li) || "";
    const course = config.getCourse ? (config.getCourse(li) || "") : "";
    const imgSrc = (li.querySelector("img")?.getAttribute("src")) || "";
    const expired = config.expiredRe.test(imgSrc);
    const remainText = config.getRemainText(li);
    const remainMs = parseRemainMs(remainText);
    const item = {
      title, status,
      courseId: q.courseId || "",
      clazzId: q.clazzId || q.classId || "",
      [config.idKey]: id,
      expired, remainText, remainMs,
      deadline: remainMs == null ? null : Date.now() + remainMs,
      rawUrl: config.resolveUrl ? config.resolveUrl(dataUrl) : dataUrl
    };
    if (course) item.course = course;
    items.push(item);
  }
  return items;
}

function parseWorks(html) {
  return parseListItems(html, {
    label: "作业",
    dataRe: /taskrefId|workRelationId/,
    getId: q => q.taskrefId || q.workRelationId, idKey: "workId",
    getTitle: li => {
      const p = $('p[aria-hidden="true"]', li);
      return p && p.textContent.trim();
    },
    getStatus: li => { const el = $(".status", li); return el && el.textContent.trim(); },
    getCourse: li => {
      const span = [...$$("span", li)].find(s => /《.+》/.test(s.textContent));
      return span && span.textContent.trim();
    },
    expiredRe: /task-work-gray/,
    getRemainText: li => { const s = $(".fr", li); return s ? s.textContent.trim() : ""; }
  });
}

// ============ 考试数据 ============

// 解析手机版考试聚合页，返回考试列表
function parseExams(html) {
  return parseListItems(html, {
    label: "考试",
    dataRe: /task-exam/,
    idField: "taskrefId", idKey: "examId",
    getTitle: (li, q) => {
      const dt = $("dt", li);
      return (dt && dt.textContent.trim()) || li.getAttribute("title");
    },
    getStatus: li => { const el = $(".ks_state", li); return el && el.textContent.trim(); },
    expiredRe: /ks_02/,
    getRemainText: li => {
      const dd = $("dd", li);
      let text = dd ? dd.textContent.trim() : "";
      if (!text) {
        const dl = $(".ks_text", li);
        const aria = (dl && dl.getAttribute("aria-label")) || "";
        const mt = /剩余时间[:：]\s*([^;；]*)/.exec(aria);
        if (mt) text = mt[1].trim();
      }
      return text;
    },
    resolveUrl: dataUrl => /^https?:\/\//i.test(dataUrl) ? dataUrl : "https://mooc1-api.chaoxing.com" + dataUrl
  });
}

// 拉手机版考试聚合页。任何失败都保留已有数据与缓存，只有认证失败才进入登录链路。
async function fetchExams() {
  const examUrl = "https://mooc1-api.chaoxing.com/exam-ans/exam/phone/examcode";
  const load = () => fetchWithFallback(
    examUrl,
    { retryRead: true }, t => !(/task-exam|ks_list|goTask/.test(t)), "考试聚合页 examcode"
  );
  const { text, ok, status } = await fetchWithLoginRetry(load, examUrl);
  if (!ok) {
    log("✗ 考试聚合页加载失败，本次保留已有数据与缓存");
    if (isAuthFailure(text, status)) {
      throw new NeedLoginError("登录后仍无法读取考试，可点「打开学习通登录页」完成验证后再刷新。");
    }
    throw new Error("考试请求失败或页面结构异常 status=" + status);
  }
  const exams = parseExams(text);
  log("解析到考试:", exams.length, "个");
  return exams;
}

// 电脑版考试集合页地址（未交卷考试的电脑版入口；「打开本课考试集合页」也复用它）。
// 实测该页是前端壳、列表由页内 JS 拉取，带 courseid/clazzid 即可打开（cpi/enc 可选，带上更贴近站内用法）。
function examListUrl(courseId, clazzId, { cpi = "", enc = "" } = {}) {
  return cxUrl("https://mooc1.chaoxing.com/exam-ans/mooc2/exam/exam-list", {
    courseid: courseId, clazzid: clazzId, cpi, enc
  });
}

// 为某课程的每个考试推导电脑版链接，构建 examId→电脑版链接映射。
// 原理：已完成考试的手机 task-exam 链接会 302 重定向到 /exam/phone/look?examAnswerId=xxx，
// 据此得到答卷 id 与 cpi，即可组装电脑版"查看答卷"页链接
// （与 chaoxing 电脑版考试集合页前端的 viewExamAnswer() 完全一致：/exam-ans/exam/test/look?courseId&classId&examId&examAnswerId&cpi）。
// 关键：必须 redirect:"follow" —— manual 重定向返回的是 opaque-redirect 响应
// （type=opaqueredirect、status=0、headers 为空、body=null），浏览器一律不允许读取 Location，
// 所以旧写法读 Location 恒定拿不到 examAnswerId/cpi，电脑版链接永远为空（已实测）。
// 未交考试的手机链接直接 200 到作答页、无 examAnswerId：它没有"查看答卷"页，
// 而"进入考试"需要服务端校验（考试码/验证码/签名/人脸，见集合页 startTest→reVersionTestStartNew），
// 扩展不自行拼 start 链接，改为指向本课电脑版考试集合页，由 chaoxing 页面内完成"进入考试"。
async function buildExamDesktopMap(courseId, clazzId, exams) {
  const map = {};
  for (const e of exams) {
    if (e.expired) {
      log("跳过过期考试", e.examId, "的电脑版探测");
      continue;
    }
    try {
      const probeUrl = chaoxingHttpsUrl(e.rawUrl, "https://mooc1-api.chaoxing.com");
      if (!probeUrl) {
        log("⚠ 考试", e.examId, "链接不是学习通域名，跳过探测");
        continue;
      }
      const r = await cxFetch(probeUrl, {
        credentials: "include",
        redirect: "follow",
        headers: { "accept": "text/html,application/xhtml+xml,*/*;q=0.8" }
      });
      // 消费响应体：避免 devtools 里留下挂起/已取消的条目（该面板是主要排查入口）
      const body = await r.text();
      const finalUrl = chaoxingHttpsUrl(r.url || "");
      if (!finalUrl) {
        log("⚠ 考试", e.examId, "探测无学习通最终 URL，保持手机版");
        continue;
      }
      // 最终地址形如 .../exam-ans/exam/phone/look?...&examAnswerId=xxx&cpi=xxx#INNER，
      // 用 URLSearchParams 取值可自动忽略 #INNER 片段
      const sp = new URL(finalUrl).searchParams;
      const answerId = sp.get("examAnswerId") || "";
      const cpi = sp.get("cpi") || "";
      if (/^\d+$/.test(answerId) && /^\d+$/.test(cpi)) {
        // 已完成：有"查看答卷"页，直接给它电脑版链接
        const desktopUrl = cxUrl("https://mooc1-api.chaoxing.com/exam-ans/exam/test/look", {
          courseId, classId: clazzId, examId: e.examId, examAnswerId: answerId, cpi
        });
        map[e.examId] = desktopUrl;
        log("✓ 考试", e.examId, "电脑版查看试卷 →", desktopUrl);
        continue;
      }
      // 未交卷 / 暂无答卷：从作答准备页里取 cpi（<input id="cpi" value="...">），指向电脑版集合页
      const cpiInPage = /id="cpi"[^>]*value="(\d+)"/.exec(body);
      if (cpiInPage) {
        const listUrl = examListUrl(courseId, clazzId, { cpi: cpiInPage[1] });
        map[e.examId] = listUrl;
        log("✓ 考试", e.examId, "未交卷 → 电脑版考试集合页（页内点「进入考试」）", listUrl);
      } else {
        log("⚠ 考试", e.examId, "无电脑版（未交或暂无答卷），保持手机版");
      }
    } catch (err) {
      log("✗ 考试", e.examId, "电脑版链接推导失败:", err.message);
    }
  }
  return map;
}

// 为所有考试课程构建 examId→电脑版链接映射 { [courseId_clazzId]: { [examId]: desktopUrl } }。
// prevMaps 为上一次的映射；reuse=true（后台静默刷新）且某课程的考试集合完全没变时直接复用，
// 跳过该课程的逐场 302 探测——探测是请求量最大的部分，也是高频调用拦截的主要来源。
async function buildAllExamDesktopMaps(exams, prevMaps = {}, { reuse = false, prevItems = [] } = {}) {
  const maps = {};
  const groups = groupByCourse(exams);
  const signature = list => list.map(e =>
    [e.examId, e.status, e.expired ? 1 : 0, e.rawUrl].join("\t")
  ).sort().join("\n");
  for (const [key, g] of groups) {
    const [courseId, clazzId] = key.split("_");
    const prev = prevMaps[key] || {};
    const probeList = g.list.filter(e => !e.expired);
    const ids = probeList.map(e => e.examId).sort().join(",");
    const prevIds = Object.keys(prev).sort().join(",");
    if (!probeList.length) {
      maps[key] = {};
      log("课程", key, "考试均已过期，跳过电脑版探测");
      continue;
    }
    const prevProbeList = prevItems.filter(e =>
      e.courseId === courseId && e.clazzId === clazzId && !e.expired
    );
    if (reuse && prevIds && prevIds === ids && signature(probeList) === signature(prevProbeList)) {
      maps[key] = prev;
      log("课程", key, "考试集合及状态未变化，复用电脑版链接", Object.keys(prev).length, "个（跳过逐场探测）");
      continue;
    }
    try {
      const m = await buildExamDesktopMap(courseId, clazzId, probeList);
      maps[key] = m;
      log("课程", key, "电脑版考试链接:", Object.keys(m).length, "/", probeList.length, "个");
    } catch (e) {
      maps[key] = {};
      log("课程", key, "电脑版考试获取失败:", e.message);
    }
  }
  return maps;
}

const desktopCache = {};
const desktopEncCache = {};

// 进入课程中间页，拿到含 workEnc/examEnc 的中间页 HTML。
// 关键：stucoursemiddle 需要带 referer=interaction 才会正确 302 到课程中间页，
// 否则重定向到登录。中间页的 enc+t 由服务端在 302 时生成并绑定。
async function getMiddlePage(courseId, clazzId) {
  const entry = cxUrl("https://mooc1.chaoxing.com/visit/stucoursemiddle", {
    courseid: courseId, clazzid: clazzId, ismooc2: "1", v: "2"
  });

  // redirect follow + referrer 固定为 interaction，让浏览器自动跟随到中间页。
  // 注意：Referer 是 Forbidden header，写进 headers 会被浏览器静默丢弃，真正生效的是 referrer 选项。
  // 该 referrer 与请求地址不同源，浏览器会把此请求的引用站点策略强制为 unsafe-url
  // （devtools 里「引用站点策略: unsafe-url」即来源于此），属预期副作用而非错误。
  try {
    const r = await cxFetch(entry, {
      credentials: "include",
      redirect: "follow",
      referrer: REFERER_INTERACTION
    });
    const url = chaoxingHttpsUrl(r.url);
    const text = await r.text();
    if (url && /mycourse\/stu/.test(url) && /workEnc|examEnc/.test(text)) {
      log("✓ 中间页 follow 成功 url=", url);
      return text;
    }
    log("↻ follow 未到中间页（url=" + (url || r.url || "").slice(0, 60) + "…）");
  } catch (e) {
    log("↻ follow 异常:", e.message);
  }
  return null;
}

async function getDesktopWorkMap(courseId, clazzId) {
  const key = `${courseId}_${clazzId}`;
  if (desktopCache[key]) return desktopCache[key];

  log("—— 获取电脑版链接 课程 " + courseId + "/" + clazzId + " ——");

  // 1. 进入课程中间页，拿到含 workEnc 的 HTML（复用 getWorkEnc：同样的 getMiddlePage +
  //    workEnc 正则提取 + desktopEncCache 缓存，缓存键与错误文案一致）
  const workEnc = await getWorkEnc(courseId, clazzId);
  log("✓ workEnc:", workEnc);

  // 3. 访问电脑版作业集合页，提取电脑版链接
  // 不写 referer 头：Referer 是 Forbidden header，放进 headers 会被浏览器静默丢弃，
  // 写了等于没写，删掉以免被误读成"已带 referer"（当前行为保持不变）。
  const listUrl = cxUrl("https://mooc1.chaoxing.com/mooc2/work/list", {
    courseId, classId: clazzId, enc: workEnc
  });
  const { text: listHtml, ok: listOk } = await fetchWithFallback(
    listUrl, {},
    // loginDetect 语义：返回 true 表示"是登录页"。正常集合页含 work/task 或 goTask。
    t => !(/work\/task\?|goTask/.test(t)), "作业集合页 work/list"
  );
  if (!listOk) throw new Error("作业集合页访问失败或返回登录页");

  const map = {};
  const re = /work\/task\?([^"'\\]+)/g;
  let m;
  while ((m = re.exec(listHtml)) !== null) {
    const q = parseQuery(m[1]);
    if (q.workId && q.answerId) {
      map[q.workId] = `https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?${m[1]}`;
    }
  }
  log("✓ 电脑版链接数:", Object.keys(map).length);
  if (Object.keys(map).length === 0) throw new Error("作业集合页无电脑版作业链接");
  desktopCache[key] = map;
  return map;
}

// 课程目录：名称映射 + 逐课扫描用的 courseId/clazzId 列表。
// 作业链路的课程名允许降级为空；任务链路必须保留真实错误，不能把网络故障当成未登录。
async function fetchCourseCatalog({ tolerateErrors = true } = {}) {
  try {
    const load = () => fetchWithFallback(
      "https://mooc2-ans.chaoxing.com/mooc2-ans/visit/courselistdata",
      {
        retryRead: true,
        // 作业页只用目录补充课程名，不能让它拖住整页 30 秒。
        signal: tolerateErrors ? AbortSignal.timeout(5000) : undefined,
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
          "x-requested-with": "XMLHttpRequest"
        },
        body: "courseType=1&courseFolderId=0&query=&pageHeader=-1&single=0&superstarClass=0&isFirefly=0&fid="
      },
      t => !(/course-list|courseName|课程/.test(t)),
      "课程列表 courselistdata"
    );
    // 作业页由作业请求负责认证。避免作业已返回后，较慢的目录请求又发起登录。
    const { text: html, ok, status } = await (tolerateErrors ? load() : fetchWithLoginRetry(load));
    if (!ok) {
      if (!tolerateErrors) {
        if (isAuthFailure(html, status)) throw new NeedLoginError("登录后仍无法读取课程列表。");
        throw new Error("课程列表请求失败或页面结构异常 status=" + status);
      }
      return { names: {}, courses: [], authRequired: isAuthFailure(html, status) };
    }
    const doc = new DOMParser().parseFromString(html, "text/html");
    const map = {};
    const courses = [];
    for (const card of $$(".course", doc)) {
      const idEl = $(".courseId", card);
      const clazzEl = $(".clazzId", card);
      const nameEl = $(".course-name", card);
      const courseId = idEl && idEl.value;
      const clazzId = clazzEl && clazzEl.value;
      const name = nameEl && nameEl.textContent.trim();
      if (!courseId || !clazzId) continue;
      const cpi = $(".curPersonId", card)?.value || "";
      courses.push({ courseId, clazzId, cpi });
      if (name) map[`${courseId}_${clazzId}`] = name;
    }
    return { names: map, courses };
  } catch (e) {
    log("课程列表获取异常:", e.message);
    if (!tolerateErrors) throw e;
    return { names: {}, courses: [] };
  }
}

// 目录缺失时，优先采用作业中随附的课程名，再尝试上一次的名称。
function workCourseNames(items, names, previous) {
  // 只复用本次列表中课程和班级都相同的名称，不带入旧账号的整份目录。
  const result = { ...names };
  for (const item of items) {
    if (!item.courseId || !item.clazzId) continue;
    const key = itemCourseKey(item);
    if (!names[key] && item.course) result[key] = item.course;
    else if (!result[key] && previous[key]) result[key] = previous[key];
  }
  return result;
}

// ============ 章节作业（学习记录 → 章节测验） ============

const CHAPTER_BASE = "https://stat2-ans.chaoxing.com/stat2/chapter-exam/s/";

function chapterIndexUrl({ courseId, clazzId, cpi }) {
  return cxUrl(CHAPTER_BASE + "index", { courseid: courseId, cpi, clazzid: clazzId, ut: "s" });
}

function parseChapterWork(row, course) {
  // identif=1 是章节分组标题。一个章节内可以有多份测验，同一测验也可能被复用。
  if (row.identif === 1) return null;
  if (row.identif !== 0 || !row.chapterId || row.workId == null) throw new Error("章节测验条目格式异常");
  // 部分真实测验的 workId 为 0，补上标题以区分同节内的多份测验。
  const workKey = Number(row.workId) === 0 ? "0_" + row.title : row.workId;
  const redo = row.status === 1 && row.redoUnSubmit;
  const status = redo ? "重做未提交" : row.statusStr || (row.status === 4 ? "已完成" : "状态未知");
  const done = !redo && (row.status === 4 || /^(已完成|已提交|待批阅|已批阅)$/.test(status));
  const closed = row.chapterStatus === "close" || /已截止|已过期|已结束/.test(status);
  return {
    ...course, chapterId: String(row.chapterId), chapterWorkId: row.chapterId + "_" + workKey,
    title: row.title || "章节测验", chapterName: row.chapterName || "",
    typeLabel: row.isNonJob ? "非任务点" : "任务点",
    status: closed ? status + " · 已关闭" : status,
    completion: done ? "done" : "pending", expired: closed
  };
}

async function fetchChapterWorksForCourse(course) {
  const { courseId, clazzId, cpi } = course;
  if (!cpi) throw new Error("课程缺少学生标识，无法读取章节作业");
  const items = new Map();
  const pageSize = 16;
  let total;
  // 与网页保持一致，status=0 查询全部，pEnc 为空。空课的 currentPageNo 与 totalPage 均为 0。
  const url = new URL(CHAPTER_BASE + "tests/data");
  url.search = new URLSearchParams({ clazzid: clazzId, courseid: courseId, cpi, ut: "s", pEnc: "", pageSize, status: 0 });
  for (let page = 1; ; page++) {
    url.searchParams.set("page", page);
    let data;
    const load = () => fetchWithFallback(url.href, {
      headers: { accept: "application/json, text/plain, */*", "x-requested-with": "XMLHttpRequest" },
      referrer: chapterIndexUrl(course)
    }, text => {
      try {
        const result = JSON.parse(text);
        data = result.status === true && result.data;
        return !data;
      } catch { return true; }
    }, "章节测验列表");
    const { text, ok, status } = await fetchWithLoginRetry(load);
    if (!ok && isAuthFailure(text, status)) throw new NeedLoginError("请登录学习通后刷新章节作业。");
    const { pageInfo, results } = data || {};
    total ??= pageInfo?.totalResult;
    if (!ok || !Array.isArray(results) || !Number.isInteger(total) || total < 0 ||
        pageInfo?.totalResult !== total || pageInfo.totalPage !== Math.ceil(total / pageSize) ||
        pageInfo.currentPageNo !== (total === 0 ? 0 : page)) {
      throw new Error("章节测验分页异常");
    }
    for (const row of results) {
      const item = parseChapterWork(row, course);
      if (item) items.set(item.chapterWorkId, item);
    }
    if (page >= pageInfo.totalPage) {
      if (items.size !== total) throw new Error("章节测验数量与列表不符");
      return [...items.values()];
    }
  }
}

async function buildAllChapterWorks(courses) {
  const lists = [];
  let failure;
  await mapTaskStatuses(courses, 3, async (course, i) => {
    if (failure) return;
    try {
      lists[i] = await fetchChapterWorksForCourse(course);
    } catch (e) {
      log("章节作业获取失败", course.courseId, e.message);
      if (!failure || isNeedLogin(e)) failure = e;
    }
  });
  if (isNeedLogin(failure) || isFetchNetworkError(failure)) throw failure;
  if (failure) throw new Error("章节作业读取不完整，请稍后刷新。");
  return lists.flat();
}

function chapterTransferUrl(item, enc, openc) {
  const { courseId, clazzId, cpi, chapterId } = item;
  const refer = cxUrl("https://mooc1.chaoxing.com/mycourse/studentstudy", {
    chapterId, courseId, clazzid: clazzId, enc, mooc2: 1, cpi, openc
  });
  return cxUrl("https://mooc1.chaoxing.com/mycourse/transfer", {
    moocId: courseId, clazzid: clazzId, ut: "s", refer
  });
}

async function openChapterWork(item) {
  const index = chapterIndexUrl(item);
  if (item.expired) return openTab(index);
  // 仅在点击时读网页的跳转参数，刷新列表不会打开学习页或缓存临时链接。
  try {
    const response = await cxFetch(index);
    if (response.ok) {
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      const enc = $("#enc", doc)?.value;
      const openc = $("#openc", doc)?.value;
      if (enc && openc) return openTab(chapterTransferUrl(item, enc, openc));
    }
  } catch (e) {
    log("章节链接读取失败，改为打开本课章节测验列表", e.message);
  }
  openTab(index);
}

// ============ 任务（课堂活动，逐科目） ============

// 活动列表页自己用的接口。stuActiveList 只是壳，列表不在 HTML 里。
// activeType 含义与过期判断见 app.util.js（TASK_TYPE_LABELS / isTaskExpired）。
// 19 作业 / 45 通知 / 17 直播 / 文档教案等资源型活动不属于待办任务，不进本页签。
const TASK_FID = "405";
const TASK_LIST_URL = "https://mobilelearn.chaoxing.com/v2/apis/active/student/activelist";
const TASK_DISCUSS_INFO_URL = "https://mobilelearn.chaoxing.com/v2/apis/discuss/getTopicDiscussInfo";
const TASK_QUIZ_DETAIL_URL = "https://mobilelearn.chaoxing.com/v2/apis/quiz/quizDetail";
const TASK_QUIZ_DETAIL2_URL = "https://mobilelearn.chaoxing.com/v2/apis/quiz/quizDetail2";
const TASK_STATUS_CONCURRENCY = 4;
const TASK_DISCUSS_MAX_PAGES = 50;
const TASK_TYPES = new Set([2, 74, 4, 5, 50, 11, 14, 23, 35, 42, 43, 68, 82]);

// 本课活动列表页（组头「打开本课活动」与 35 等复杂类型的回退地址共用）。
function courseActiveListUrl(courseId, clazzId) {
  return cxUrl("https://mobilelearn.chaoxing.com/page/active/stuActiveList", {
    courseid: courseId, clazzid: clazzId, fid: TASK_FID, ut: "s"
  });
}

// 各类型详情页地址，与 stuActiveList 的 activeClick 分支一致。
// 5 主题讨论详情需一次接口取 topicV3Url，点击时动态解析（见 openDiscussTask）；
// 35 分组任务跳转依赖发放时字段组合，退回本课活动列表。
function taskDetailUrl(activeType, it, courseId, clazzId) {
  const q = { courseId, classId: clazzId, activeId: String(it.id), fid: TASK_FID, timetable: "0" };
  switch (Number(activeType)) {
    case 2: case 74:
      return cxUrl("https://mobilelearn.chaoxing.com/page/sign/signIn", q);
    case 4:
      return cxUrl("https://mobilelearn.chaoxing.com/page/answer/stuAnswer", q);
    case 11:
      return cxUrl("https://mobilelearn.chaoxing.com/page/selectperson/stuSelectPerson", q);
    case 14:
      return cxUrl("https://mobilelearn.chaoxing.com/page/quiz/stu/answerQuestion", q);
    case 23:
      return cxUrl("https://mobilelearn.chaoxing.com/page/score/stuScoreAnswer",
        Object.assign({ userStatus: String(it.userStatus == null ? "" : it.userStatus) }, q));
    case 42:
      return cxUrl("https://mobilelearn.chaoxing.com/page/quiz/stu/answerQuestion2", q);
    case 43:
      return cxUrl("https://mobilelearn.chaoxing.com/page/qvote/stu/answerQvote", q);
    case 50:
      return cxUrl("https://mobilelearn.chaoxing.com/page/topicDiscuss/student/stu_reply_discuss",
        Object.assign({ cpi: "", showOnScreenShare: "true" }, q));
    case 68:
      return cxUrl("https://mobilelearn.chaoxing.com/page/interactivepractice/stu/answerQu", q);
    case 82:
      return cxUrl("https://mobilelearn.chaoxing.com/page/groupDiscuss/student/detail.html", q);
    default:
      return "";
  }
}

function parseActiveTasks(data, courseId, clazzId) {
  const list = data && data.data && Array.isArray(data.data.activeList) ? data.data.activeList : [];
  const items = [];
  for (const it of list) {
    const t = Number(it.activeType != null ? it.activeType : it.type);
    if (!TASK_TYPES.has(t)) continue;
    const id = it.id != null ? String(it.id) : "";
    if (!id) continue;
    const expired = isTaskExpired(it.logo, it.status);
    const end = typeof it.endTime === "number" ? it.endTime : null;
    const label = taskTypeLabel(t, it);
    const openKind = t === 5 ? "discuss" : t === 35 ? "course" : "url";
    items.push({
      courseId,
      clazzId,
      taskId: id,
      activeType: t,
      typeLabel: label,
      title: (it.nameOne || "").trim() || label,
      status: expired ? "已结束" : "进行中",
      completion: taskCompletionKind(t) ? "unknown" : null,
      expired,
      deadline: !expired && end ? end : null,
      remainMs: !expired && end ? end - Date.now() : null,
      logo: String(it.logo || ""),
      openKind,
      rawUrl: openKind === "url" ? taskDetailUrl(t, it, courseId, clazzId) : courseActiveListUrl(courseId, clazzId)
    });
  }
  return items;
}

async function fetchTasksForCourse(courseId, clazzId) {
  const url = cxUrl(TASK_LIST_URL, {
    fid: TASK_FID,
    courseId,
    classId: clazzId,
    showNotStartedActive: "0"
  });
  const load = () => fetchWithFallback(
    url,
    {
      headers: {
        accept: "application/json, text/plain, */*",
        "x-requested-with": "XMLHttpRequest"
      },
      referrer: SIGNIN_PAGE
    },
    t => {
      try {
        const data = JSON.parse(t);
        return !(data && data.result === 1 && data.data && Array.isArray(data.data.activeList));
      } catch (e) {
        return true;
      }
    },
    "任务列表 activelist " + courseId
  );
  const { text, ok, status } = await fetchWithLoginRetry(load, SIGNIN_PAGE);
  if (!ok) {
    const err = new Error("任务列表 status=" + status);
    if (status === 401 || status === 403 || /passport|登录/.test(text.slice(0, 400))) {
      throw new NeedLoginError("登录后仍无法读取任务，可点「打开学习通登录页」完成验证后再刷新。");
    }
    throw err;
  }
  return parseActiveTasks(JSON.parse(text), courseId, clazzId);
}

// 完成状态接口均为只读 JSON。业务结构不符合预期时按未通过检测处理，由调用方标为 unknown。
async function fetchTaskJson(url, label, validate, referrer = SIGNIN_PAGE) {
  let parsed = null;
  const { text, ok, status } = await fetchWithFallback(
    url,
    {
      headers: {
        accept: "application/json, text/plain, */*",
        "x-requested-with": "XMLHttpRequest"
      },
      referrer
    },
    t => {
      try {
        parsed = JSON.parse(t);
        return !validate(parsed);
      } catch (e) {
        parsed = null;
        return true;
      }
    },
    label
  );
  if (!ok) {
    if (isAuthFailure(text, status)) throw new NeedLoginError("登录后仍无法读取任务完成状态。");
    throw new Error(label + " 请求失败或响应异常 status=" + status);
  }
  return parsed;
}

async function fetchQuizTaskCompletion(item) {
  const v2 = Number(item.activeType) === 42;
  const url = cxUrl(v2 ? TASK_QUIZ_DETAIL2_URL : TASK_QUIZ_DETAIL_URL, {
    activeId: item.taskId,
    moreClassAttendEnc: "",
    DB_STRATEGY: v2 ? "PRIMARY_KEY" : "",
    STRATEGY_PARA: v2 ? "activeId" : ""
  });
  const data = await fetchTaskJson(
    url,
    "练习/问卷状态 " + item.taskId,
    d => d && Number(d.result) === 1 && d.data && typeof d.data === "object"
  );
  return quizCompletion(data);
}

async function fetchDiscussionInfo(taskId) {
  const data = await fetchTaskJson(
    cxUrl(TASK_DISCUSS_INFO_URL, { activeId: taskId }),
    "讨论状态信息 " + taskId,
    d => d && Number(d.result) === 1 && d.data && d.data.uuid && d.data.bbsid
  );
  return data.data;
}

function discussionOrigin(info) {
  const candidate = info.groupwebDomain || info.topicV3Url || "https://groupweb.chaoxing.com";
  const safe = chaoxingHttpsUrl(candidate);
  return safe ? new URL(safe).origin : "";
}

// 同批讨论共享一次当前用户 ID 请求；只保留 puid，不把页面或个人信息写入缓存。
async function fetchDiscussionUserPuid(info) {
  const pageUrl = chaoxingHttpsUrl(info.topicV3Url);
  if (!pageUrl) throw new Error("讨论页地址无效，无法识别当前用户");
  const load = () => fetchWithFallback(
    pageUrl,
    { referrer: SIGNIN_PAGE },
    t => !parseDiscussionUserPuid(t),
    "讨论当前用户 " + (info.activeId || "")
  );
  let { text, ok, status } = await load();
  if (!ok && isAuthFailure(text, status)) {
    await warmChaoxing(pageUrl);
    ({ text, ok, status } = await load());
  }
  const puid = ok ? parseDiscussionUserPuid(text) : "";
  if (!puid) throw new Error("讨论当前用户识别失败 status=" + status);
  return puid;
}

async function fetchDiscussionReplyPage(info, { top = false, lastValue = null, lastAuxValue = null } = {}) {
  const origin = discussionOrigin(info);
  if (!origin) throw new Error("讨论接口域名无效");
  const url = cxUrl(origin + (top ? "/pc/invitation/getTopReplyList" : "/pc/invitation/getReplyList"), {
    bbsid: info.bbsid,
    uuid: info.uuid,
    order: "2",
    lastValue,
    lastAuxValue
  });
  return fetchTaskJson(
    url,
    (top ? "讨论置顶回复 " : "讨论回复 ") + (info.activeId || ""),
    d => d && d.status === true && Array.isArray(d.datas),
    chaoxingHttpsUrl(info.topicV3Url) || SIGNIN_PAGE
  );
}

async function fetchDiscussionTaskCompletion(item, getPuid) {
  const info = await fetchDiscussionInfo(item.taskId);
  const puid = await getPuid(info);
  let lastValue = null;
  let lastAuxValue = null;
  let reachedEnd = false;
  const offsets = new Set();

  // 未找到本人回复时不能只看第一页；只有读到末页并再检查置顶回复，才能判未回复。
  for (let page = 0; page < TASK_DISCUSS_MAX_PAGES; page++) {
    const data = await fetchDiscussionReplyPage(info, { lastValue, lastAuxValue });
    if (data.datas.some(reply => isOwnDiscussionReply(reply, puid))) return "done";
    const poff = data.poff || {};
    if (!data.datas.length || Number(poff.lastPage) === 1) {
      reachedEnd = true;
      break;
    }
    if (poff.lastValue == null || poff.lastValue === "") throw new Error("讨论回复分页缺少偏移量");
    const signature = JSON.stringify([poff.lastValue, poff.lastAuxValue == null ? null : poff.lastAuxValue]);
    if (offsets.has(signature)) throw new Error("讨论回复分页偏移重复");
    offsets.add(signature);
    lastValue = poff.lastValue;
    lastAuxValue = poff.lastAuxValue;
  }
  if (!reachedEnd) throw new Error("讨论回复超过分页上限，状态未确定");

  const top = await fetchDiscussionReplyPage(info, { top: true });
  return top.datas.some(reply => isOwnDiscussionReply(reply, puid)) ? "done" : "pending";
}

async function mapTaskStatuses(items, limit, worker) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  });
  await Promise.all(lanes);
}

async function enrichTaskCompletions(items) {
  const targets = items.filter(item => taskCompletionKind(item.activeType));
  let puidPromise = null;
  const getPuid = info => {
    if (!puidPromise) {
      puidPromise = fetchDiscussionUserPuid(info).catch(e => {
        puidPromise = null;
        throw e;
      });
    }
    return puidPromise;
  };
  await mapTaskStatuses(targets, TASK_STATUS_CONCURRENCY, async item => {
    try {
      item.completion = taskCompletionKind(item.activeType) === "submit"
        ? await fetchQuizTaskCompletion(item)
        : await fetchDiscussionTaskCompletion(item, getPuid);
    } catch (e) {
      item.completion = "unknown";
      log("⚠ 任务完成状态读取失败", item.taskId, e.message);
    }
  });
  return items;
}

// 逐课串行。任一课程失败都放弃整批提交，避免残缺列表覆盖完整缓存。
async function buildAllTasks(courses) {
  const items = [];
  let failed = 0;
  for (const c of courses) {
    try {
      const list = await fetchTasksForCourse(c.courseId, c.clazzId);
      items.push(...list);
      log("课程", c.courseId, "任务", list.length, "个（有效", list.filter(t => !t.expired).length, "）");
    } catch (e) {
      log("课程", c.courseId, "任务获取失败:", e.message);
      if (isNeedLogin(e) || isFetchNetworkError(e)) throw e;
      failed++;
    }
  }
  if (failed) {
    throw new Error(failed + " 门课程的任务列表获取失败，请稍后刷新。");
  }
  await enrichTaskCompletions(items);
  return items;
}

// 主题讨论（activeType=5）详情地址不在列表数据里，先取 topicV3Url 再跳；
// 解析失败退回本课活动列表，不打断使用。
async function openDiscussTask(item) {
  try {
    const { text, ok } = await fetchWithFallback(
      cxUrl(TASK_DISCUSS_INFO_URL, { activeId: item.taskId }),
      {
        headers: {
          accept: "application/json, text/plain, */*",
          "x-requested-with": "XMLHttpRequest"
        },
        referrer: SIGNIN_PAGE
      },
      t => {
        try {
          const data = JSON.parse(t);
          return !(data && data.result === 1 && data.data);
        } catch (e) {
          return true;
        }
      },
      "讨论详情 discussinfo " + item.taskId
    );
    if (!ok) throw new Error("讨论详情获取失败");
    const d = JSON.parse(text).data;
    const url = (d.topicV3Url && chaoxingHttpsUrl(d.topicV3Url))
      || (d.uuid && chaoxingHttpsUrl((d.groupwebDomain || "https://groupweb.chaoxing.com")
        + "/course/topicDiscuss/info?uuid=" + encodeURIComponent(d.uuid)
        + "&activeId=" + (d.activeId != null ? d.activeId : item.taskId)
        + "&startTime=" + (d.startTime != null ? d.startTime : "")
        + "&timeLong=" + (d.timeLong != null ? d.timeLong : "")
        + "&activeStatus=" + (d.activeStatus != null ? d.activeStatus : "")
        + "&courseId=" + item.courseId));
    if (!url) throw new Error("讨论详情无跳转地址");
    openTab(url);
  } catch (e) {
    log("✗ 主题讨论打开失败，退回本课活动列表:", e.message);
    openTab(item.rawUrl);
  }
}

// ============ 隐藏记录（课程和单条记录分别持久化） ============

// MV3 扩展页面同源可用 localStorage，因此无需新增 storage 权限、不改 manifest.json。
// v2 用 courseId_clazzId_itemId，避免跨课撞 ID 时藏一个带掉另一个。
// 旧键 { work: [workId...], exam: [examId...] } 与更早的纯数组会自动迁移（旧键保留不删）。
const HIDDEN_KEY = "chaoxing.hiddenItems.v2";
const HIDDEN_LEGACY_V1_KEY = "chaoxing.hiddenItems.v1";
const HIDDEN_LEGACY_WORK_KEY = "chaoxing.hiddenWorks.v1";

const KINDS = ["work", "chapter", "exam", "task"];

function itemKindId(item, kind) {
  if (kind === "chapter") return item.chapterWorkId;
  if (kind === "exam") return item.examId;
  if (kind === "task") return item.taskId;
  return item.workId;
}

function itemHideKey(item, kind) {
  const id = itemKindId(item, kind);
  if (!id) return "";
  return `${item.courseId || ""}_${item.clazzId || ""}_${id}`;
}

function isBareId(s) {
  return typeof s === "string" && s && !s.includes("_");
}

function toIdSet(arr) {
  return new Set((Array.isArray(arr) ? arr : []).filter(x => typeof x === "string" && x));
}

// 隐藏集合：唯一状态真源，内部用 Set 维护被隐藏的 id（判存 O(1)），变更即落盘。
// 读写均包 try/catch：解析失败或存储不可用时降级为内存态，不阻塞列表渲染。
const hiddenStore = (() => {
  const state = Object.fromEntries(KINDS.map(kind => [kind, new Set()]));
  const courses = new Map();

  function load(obj) {
    for (const k of KINDS) state[k] = toIdSet(obj[k]);
    courses.clear();
    // 老版本只有条目集合。保留课程名，未加载任何列表时也能恢复整门课。
    for (const entry of Array.isArray(obj.courses) ? obj.courses : []) {
      if (!entry?.courseId || !entry.clazzId || typeof entry.course !== "string") continue;
      courses.set(itemCourseKey(entry), entry);
    }
  }

  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    if (raw) {
      // 主路径复用 readJsonStorage（getItem 幂等，二次读取安全）：
      // 解析异常在内部记「✗ …读取失败，已重置」，格式异常在 validate 里记「⚠ …」，均保持空集合。
      const obj = readJsonStorage(HIDDEN_KEY, {
        label: "隐藏记录读取失败，已重置",
        validate: o => {
          if (o && typeof o === "object" && !Array.isArray(o)) return true;
          log("⚠ 隐藏记录格式异常，已重置");
          return false;
        }
      });
      if (obj) load(obj);
    } else {
      let migrated = false;
      const v1raw = localStorage.getItem(HIDDEN_LEGACY_V1_KEY);
      if (v1raw) {
        const obj = JSON.parse(v1raw);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          for (const k of KINDS) state[k] = toIdSet(obj[k]);
          migrated = true;
          log("迁移 v1 隐藏记录: 作业", state.work.size, "个 / 考试", state.exam.size, "个（裸 ID 在加载列表后补全课程前缀）");
        }
      } else {
        const legacy = localStorage.getItem(HIDDEN_LEGACY_WORK_KEY);
        if (legacy) {
          const arr = JSON.parse(legacy);
          if (Array.isArray(arr)) {
            state.work = toIdSet(arr);
            migrated = true;
            log("迁移旧版隐藏作业记录:", state.work.size, "个");
          }
        }
      }
      if (migrated) persist();
    }
  } catch (e) {
    log("✗ 隐藏记录读取失败，已重置:", e.message);
  }

  function persist() {
    const payload = { courses: [...courses.values()] };
    for (const k of KINDS) payload[k] = [...state[k]];
    writeJsonStorage(HIDDEN_KEY, payload, { label: "隐藏记录写入失败（本次会话仍生效）" });
  }

  function summary() {
    return "当前已隐藏 " + KINDS.map(k => PIPELINES[k].label + state[k].size + "个").join(" / ");
  }

  function match(kind, item) {
    const set = state[kind];
    if (!set) return false;
    const composite = itemHideKey(item, kind);
    const bare = itemKindId(item, kind);
    return !!(composite && set.has(composite)) || !!(bare && set.has(bare));
  }

  return {
    has: (kind, item) => courses.has(itemCourseKey(item)) || match(kind, item),
    hasItem: match,
    hasCourse: key => courses.has(key),
    courses: () => [...courses.values()],
    hideCourse({ courseId, clazzId }, name) {
      const key = itemCourseKey({ courseId, clazzId });
      if (!courseId || !clazzId || courses.has(key)) return false;
      courses.set(key, { courseId, clazzId, course: name });
      persist();
      return true;
    },
    restoreCourse(key) {
      if (!courses.delete(key)) return false;
      persist();
      return true;
    },
    restoreAllCourses() {
      if (!courses.size) return false;
      courses.clear();
      persist();
      return true;
    },
    // 整门课只计一次，不把课程下的每条作业算进隐藏记录。
    size: kind => (kind ? (state[kind]?.size || 0) : KINDS.reduce((n, k) => n + state[k].size, courses.size)),
    list: kind => (state[kind] ? [...state[kind]] : []),
    reload() {
      const obj = readJsonStorage(HIDDEN_KEY, {
        validate: o => !!(o && typeof o === "object" && !Array.isArray(o))
      });
      if (!obj) return false;
      load(obj);
      return true;
    },
    prune(kind, items) {
      const set = state[kind];
      if (!set) return false;
      const valid = new Set();
      for (const it of items) {
        const composite = itemHideKey(it, kind);
        const bare = itemKindId(it, kind);
        if (composite) valid.add(composite);
        if (bare) valid.add(bare);
      }
      let changed = false;
      for (const key of [...set]) {
        if (!valid.has(key)) {
          set.delete(key);
          changed = true;
        }
      }
      if (changed) persist();
      return changed;
    },
    hide(kind, item) {
      const id = itemHideKey(item, kind);
      if (!id || !state[kind] || state[kind].has(id)) return false;
      state[kind].add(id);
      persist();
      log("隐藏" + PIPELINES[kind].label + " " + id + "，" + summary());
      track("feature_used", { feature: "hide_item" });
      return true;
    },
    restore(kind, item) {
      const set = state[kind];
      if (!set) return false;
      const composite = itemHideKey(item, kind);
      const bare = itemKindId(item, kind);
      let changed = false;
      if (composite && set.delete(composite)) changed = true;
      if (bare && set.delete(bare)) changed = true;
      if (!changed) return false;
      persist();
      log("取消隐藏" + PIPELINES[kind].label + " " + (composite || bare) + "，" + summary());
      track("feature_used", { feature: "restore_item" });
      return true;
    },
    // 列表加载后：把旧版裸 ID 升成 courseId_clazzId_id，避免跨课撞号
    migrateBareIds(kind, items) {
      const set = state[kind];
      if (!set || !items || !items.length) return;
      const bares = [...set].filter(isBareId);
      if (!bares.length) return;
      const bareSet = new Set(bares);
      let n = 0;
      for (const it of items) {
        const bare = itemKindId(it, kind);
        if (!bare || !bareSet.has(bare)) continue;
        const composite = itemHideKey(it, kind);
        if (!composite) continue;
        set.delete(bare);
        set.add(composite);
        n++;
      }
      if (n) {
        persist();
        log("隐藏" + PIPELINES[kind].label + "裸 ID 已补全课程前缀:", n, "个");
      }
    }
  };
})();

window.addEventListener("storage", e => {
  if (e.key !== HIDDEN_KEY || !hiddenStore.reload()) return;
  render();
  if (activeTab === "hidden") ensureForTab(activeTab);
});

// ============ 右键菜单（单例复用） ============

let ctxMenuEl = null;      // 菜单容器，懒创建后全局复用
let ctxMenuBound = false;  // 全局关闭事件是否已绑定

function closeContextMenu() {
  if (ctxMenuEl && ctxMenuEl.style.display !== "none") {
    ctxMenuEl.style.display = "none";
    log("关闭右键菜单");
  }
}

function ensureContextMenu() {
  if (!ctxMenuEl) {
    ctxMenuEl = el("div", { class: "ctx-menu", role: "menu" });
    ctxMenuEl.style.display = "none";
    // 菜单自身右键不再触发原生菜单
    ctxMenuEl.addEventListener("contextmenu", e => e.preventDefault());
    document.body.appendChild(ctxMenuEl);
  }
  if (!ctxMenuBound) {
    ctxMenuBound = true;
    document.addEventListener("mousedown", e => {
      if (ctxMenuEl && ctxMenuEl.style.display !== "none" && !ctxMenuEl.contains(e.target)) closeContextMenu();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeContextMenu(); });
    // capture 阶段监听滚动，可捕获任意可滚动容器的滚动
    window.addEventListener("scroll", closeContextMenu, true);
    window.addEventListener("blur", closeContextMenu);
    window.addEventListener("resize", closeContextMenu);
  }
  return ctxMenuEl;
}

// 在鼠标位置弹出菜单；items: [{ text, onClick, danger? }]，顺序即展示顺序
function showContextMenu(x, y, items) {
  const menu = ensureContextMenu();
  menu.replaceChildren();
  for (const it of items) {
    const btn = el("button", {
      class: "ctx-menu-item" + (it.danger ? " danger" : ""),
      type: "button",
      text: it.text
    });
    btn.addEventListener("click", e => {
      e.stopPropagation();
      closeContextMenu();
      if (it.onClick) it.onClick();
    });
    menu.appendChild(btn);
  }
  // 先按左上角显示以取得真实尺寸，再做视口边缘修正，避免菜单被裁切
  menu.style.left = "0px";
  menu.style.top = "0px";
  menu.style.display = "block";
  const rect = menu.getBoundingClientRect();
  const pad = 8;
  const left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
  const top = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
  menu.style.left = left + "px";
  menu.style.top = top + "px";
  log("打开右键菜单", { x: Math.round(left), y: Math.round(top), items: items.map(i => i.text) });
}

// ============ 界面渲染 ============

function statusClass(status) {
  const s = status || "";
  if (/未提交|未交|待完成|进行中/.test(s)) return "pending";
  if (/待互评|互评/.test(s)) return "review";
  return "done";
}
function statusText(status) { return status || "已完成"; }

// ============ 截止时间展示与排序 ============

const SORT_DEFAULT = "default";
const SORT_DESC = "deadline-desc";

// 生成截止时间元素：绝对截止时间 + 加粗的相对剩余时长。
// 分色规则：剩余 < 3 天=红，< 14 天=黄，其余=绿；已完成的条目不参与分色。
// 无有效剩余时间（如已完成项）返回 null。
function deadlineEl(remainMs, isDone) {
  if (remainMs == null || remainMs <= 0) return null;
  const level = isDone ? "" : remainMs < 3 * 86400000 ? "danger" : remainMs < 14 * 86400000 ? "warn" : "ok";
  const node = el("span", { class: "work-deadline" + (level ? " " + level : "") });
  node.appendChild(document.createTextNode(`${formatDeadline(Date.now() + remainMs)} 截止（`));
  node.appendChild(el("b", { class: "work-deadline-remain", text: formatRemain(remainMs) }));
  node.appendChild(document.createTextNode("）"));
  return node;
}

// 按截止时间排序：有有效截止时间且未完成的条目在前（升/降序），
// 已完成或无截止时间的条目稳定置于末尾，避免无意义剩余时间污染排序。
function sortByDeadline(list, mode) {
  const withTime = [];
  const withoutTime = [];
  for (const it of list) {
    if (it.deadline == null || !isPendingItem(it)) withoutTime.push(it);
    else withTime.push(it);
  }
  const dir = mode === SORT_DESC ? -1 : 1;
  withTime.sort((a, b) => dir * (a.deadline - b.deadline));
  return withTime.concat(withoutTime);
}

// 课程显示名：优先课程名映射，其次页面简称，最后用 id 兜底
function courseLabel(courseId, clazzId, fallback, courseNameMap) {
  return courseNameMap[`${courseId}_${clazzId}`] || fallback || `课程 ${courseId}`;
}

function itemCourseKey(it) {
  return `${it.courseId || ""}_${it.clazzId || ""}`;
}

function readSearchQuery() {
  const node = $("#searchInput");
  return node ? node.value.trim() : "";
}

function matchesQuery(it, q, courseNameMap) {
  if (!q) return true;
  const needle = q.toLowerCase();
  if ((it.title || "").toLowerCase().includes(needle)) return true;
  if ((it.chapterName || "").toLowerCase().includes(needle)) return true;
  return courseLabel(it.courseId, it.clazzId, it.course, courseNameMap).toLowerCase().includes(needle);
}

function applyQueryAndCourse(list, courseNameMap) {
  const q = readSearchQuery();
  const course = preferredCourseKey || (($("#courseSelect") && $("#courseSelect").value) || "");
  if (!q && !course) return list;
  return list.filter(it => {
    if (course && itemCourseKey(it) !== course) return false;
    return matchesQuery(it, q, courseNameMap);
  });
}

function hasQueryOrCourse() {
  return !!(readSearchQuery() || preferredCourseKey || (($("#courseSelect") && $("#courseSelect").value)));
}

function uniqueCourses(items, courseNameMap) {
  const map = new Map();
  for (const it of items) {
    if (!it.courseId) continue;
    const key = itemCourseKey(it);
    if (!map.has(key)) map.set(key, courseLabel(it.courseId, it.clazzId, it.course, courseNameMap));
  }
  return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "zh"));
}

let courseSelectSig = null; // 上次构建的课程下拉签名，未变化时跳过全量重建（render 高频路径）

function syncCourseSelect(items, courseNameMap) {
  const sel = $("#courseSelect");
  if (!sel) return;
  if (activeTab !== "hidden" && hiddenStore.hasCourse(preferredCourseKey || sel.value)) {
    preferredCourseKey = "";
    sel.value = "";
    writeUiPrefs();
  }
  const prev = preferredCourseKey || sel.value;
  const courses = uniqueCourses(items, courseNameMap);
  // 签名 = 当前选择 + 课程 key/名序列；一致说明选项集与选中值都未变，无需 replaceChildren
  const sig = prev + "\n" + courses.map(([k, name]) => k + "\t" + name).join("\n");
  if (sig === courseSelectSig) {
    sel.value = prev;
    return;
  }
  courseSelectSig = sig;
  // 当前页签没有这门课也保留选择（切作业/考试时不冲掉；列表会显示为空）
  sel.replaceChildren(el("option", { value: "", text: "全部课程" }));
  for (const [k, name] of courses) sel.appendChild(el("option", { value: k, text: name }));
  if (prev && !courses.some(([k]) => k === prev)) {
    sel.appendChild(el("option", { value: prev, text: courseNameMap[prev] || "已选课程" }));
  }
  sel.value = prev;
}

function emptyFilterNodes(kindLabel) {
  return [
    el("div", { class: "empty-title", text: `没有匹配的${kindLabel}` }),
    el("div", { class: "empty-tip", text: "试试清空搜索或更换课程" })
  ];
}

function isPendingItem(it) {
  if (it.completion === "done") return false;
  if (it.completion === "pending" || it.completion === "unknown") return true;
  return statusClass(it.status) !== "done";
}

// 可提交：作业看灰图过期；考试看 ks_02 过期或剩余时间。无截止信息时视为仍可提交。
function isSubmittableItem(it) {
  if (it.expired) return false;
  if (it.remainMs != null && it.remainMs <= 0) return false;
  return true;
}

function isActionableItem(it) {
  return isPendingItem(it) && isSubmittableItem(it);
}

// 作业 / 考试条目的统计完全同构，共用一份实现
function summarizeItems(list) {
  let pending = 0, submittable = 0, expired = 0;
  for (const it of list) {
    if (isPendingItem(it)) pending++;
    if (it.expired) expired++;
    if (isActionableItem(it)) submittable++;
  }
  return { pending, submittable, expired };
}

function taskSummaryParts(summary) {
  return [`未完成 ${summary.pending}`, `可处理 ${summary.submittable}`, `已结束 ${summary.expired}`];
}

function setNavBadge(id, count, muted, title) {
  const node = $("#" + id);
  if (!node) return;
  if (!count) {
    node.hidden = true;
    node.textContent = "";
    node.removeAttribute("title");
    return;
  }
  node.hidden = false;
  node.textContent = count > 99 ? "99+" : String(count);
  node.classList.toggle("muted", !!muted);
  if (title) node.title = title;
}

function updateNavBadges() {
  for (const [kind, id, title] of [
    ["work", "badgeWork", "可提交未完成作业"],
    ["chapter", "badgeChapter", "开放且未完成的章节测验（含非任务点）"],
    ["exam", "badgeExam", "可提交未完成考试"],
    ["task", "badgeTask", "进行中任务"]
  ]) {
    const count = PIPELINES[kind].items.filter(it => !hiddenStore.has(kind, it) && isActionableItem(it)).length;
    setNavBadge(id, count, false, title + " " + count);
  }
  const hiddenTotal = hiddenStore.size();
  setNavBadge("badgeHidden", hiddenTotal, true, "已隐藏 " + hiddenTotal);
}

function courseMenuItem(item, name) {
  if (!item.courseId || !item.clazzId) return null;
  const key = itemCourseKey(item);
  if (hiddenStore.hasCourse(key)) {
    return { text: "恢复整个课程", onClick: () => { if (hiddenStore.restoreCourse(key)) render(); } };
  }
  return { text: "隐藏整个课程", onClick: () => { if (hiddenStore.hideCourse(item, name)) render(); } };
}

function showCourseMenu(event, item, name) {
  const action = courseMenuItem(item, name);
  if (!action) return;
  event.preventDefault();
  event.stopPropagation();
  showContextMenu(event.clientX, event.clientY, [action]);
}

// 条目与课程各自有独立的隐藏开关。
// - hidden 视图（isHiddenView 为 true）：向 children 末位追加「恢复」按钮，并绑定其点击（恢复后重渲染）；
//   li 附加 hidden-item 类。
// - 右键菜单附带课程操作，调用方再给条目绑定各自的打开行为。
function addHiddenControls(item, kind, { children, isHiddenView, idKey }) {
  if (isHiddenView) {
    children.push(el("button", { class: "btn small restore-btn", type: "button", text: "恢复" }));
  }
  const li = el("li", {
    class: `work-item${item.expired ? " expired" : ""}${isHiddenView ? " hidden-item" : ""}`,
    dataset: { [idKey]: item[idKey] },
    role: "button",
    tabindex: "0"
  }, children);
  const menuItems = () => {
    const action = isHiddenView
      ? { text: "取消隐藏", onClick: () => { if (hiddenStore.restore(kind, item)) render(); } }
      : { text: "隐藏" + PIPELINES[kind].label, onClick: () => { if (hiddenStore.hide(kind, item)) render(); } };
    const name = li.querySelector(".work-course") || li.closest(".course-group")?.querySelector(".course-name");
    const course = name && courseMenuItem(item, name.textContent);
    return course ? [action, course] : [action];
  };
  li.addEventListener("contextmenu", ev => {
    ev.preventDefault();
    showContextMenu(ev.clientX, ev.clientY, menuItems());
  });
  li.addEventListener("keydown", ev => {
    if (ev.target !== li) return;
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      li.click();
    } else if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
      ev.preventDefault();
      const rect = li.getBoundingClientRect();
      showContextMenu(rect.left + 16, rect.top + 16, menuItems());
    }
  });
  if (isHiddenView) {
    li.querySelector(".restore-btn").addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      if (hiddenStore.restore(kind, item)) render();
    });
  }
  return li;
}

// 构建条目公共 children：课程名、标题、截止时间、链接类型标签、状态徽章。
// linkMeta 由调用方提供 { text, style?, title? }，抹平作业/考试差异。
function buildItemChildren(item, courseNameMap, showCourse, linkMeta) {
  const children = [];
  if (showCourse) {
    children.push(el("span", {
      class: "work-course",
      text: courseLabel(item.courseId, item.clazzId, item.course, courseNameMap)
    }));
  }
  const title = el("span", { class: "work-title", text: item.title });
  if (item.chapterName) title.appendChild(el("span", { class: "chapter-name", text: item.chapterName }));
  children.push(title);
  const dl = deadlineEl(item.remainMs, !isPendingItem(item));
  if (dl) children.push(dl);
  children.push(el("span", {
    class: "work-link-type",
    text: linkMeta.text,
    style: linkMeta.style || "",
    title: linkMeta.title || ""
  }));
  const badge = item.chapterWorkId ? item.completion : statusClass(item.status);
  children.push(el("span", { class: `badge ${badge}`, text: statusText(item.status) }));
  return children;
}

// 构建作业列表 DOM；showCourse 为 true 时在条目内显示课程名（扁平排序模式）。
// opts.context === "hidden" 时为「已隐藏」视图：条目附加「恢复」按钮，右键菜单为「取消隐藏」。
function buildWorkList(items, courseNameMap, showCourse, opts = {}) {
  const isHiddenView = opts.context === "hidden";
  const ul = el("ul", { class: "work-list" });
  for (const w of items) {
    const labelText = w.expired ? "已过期" : "待打开";
    const children = buildItemChildren(w, courseNameMap, showCourse, { text: labelText });
    const li = addHiddenControls(w, "work", { children, isHiddenView, idKey: "workId" });
    // 把初始文案写进 dataset，供 openWork 恢复时读取，避免跨函数硬编码
    const linkTypeEl = li.querySelector(".work-link-type");
    if (linkTypeEl) linkTypeEl.dataset.orig = labelText;
    li.addEventListener("click", () => openWork(w, li));
    ul.appendChild(li);
  }
  return ul;
}

function appendChapterBody(container, list, names, opts = {}) {
  // 统计页没有截止时间，始终按课程及原章节顺序展示。
  appendGroupedList(container, list, names, SORT_DEFAULT, opts, {
    countText: g => `${g.list.length} 项`,
    openLinkText: "本课章节测验",
    onOpenCourse: (_, __, first) => openTab(chapterIndexUrl(first)),
    buildList(items) {
      const ul = el("ul", { class: "work-list" });
      for (const item of items) {
        const children = buildItemChildren(item, names, false, {
          text: item.typeLabel, title: item.expired ? "查看本课测验列表" : "打开所在章节"
        });
        const li = addHiddenControls(item, "chapter", {
          children, isHiddenView: opts.context === "hidden", idKey: "chapterWorkId"
        });
        li.addEventListener("click", () => openChapterWork(item));
        ul.appendChild(li);
      }
      return ul;
    }
  });
}

// 课堂任务列表（签到/随堂练习/主题讨论等）。点击打开对应详情页；过期项仍可打开查看。
function buildTaskList(items, courseNameMap, showCourse, opts = {}) {
  const isHiddenView = opts.context === "hidden";
  const ul = el("ul", { class: "work-list" });
  for (const t of items) {
    const children = buildItemChildren(t, courseNameMap, showCourse, {
      text: t.typeLabel,
      style: t.expired ? "" : "color:var(--link-type-pc)",
      title: "打开" + t.typeLabel
    });
    if (taskCompletionKind(t.activeType)) {
      const completion = t.completion || "unknown";
      const label = taskCompletionLabel(t.activeType, completion);
      children.push(el("span", {
        class: `badge task-completion ${completion === "done" ? "done" : completion === "pending" ? "pending" : "review"}`,
        text: label,
        title: completion === "unknown" ? label + "，请打开详情确认" : label
      }));
    }
    const li = addHiddenControls(t, "task", { children, isHiddenView, idKey: "taskId" });
    li.addEventListener("click", async () => {
      if (t.openKind === "discuss") await openDiscussTask(t);
      else openTab(t.rawUrl);
      track("feature_used", { feature: "open_task" });
    });
    ul.appendChild(li);
  }
  return ul;
}

function appendTaskBody(container, list, courseNameMap, mode, opts = {}) {
  appendGroupedList(container, list, courseNameMap, mode, opts, {
    courseSource: () => "",
    countText: g => `${g.list.length} 项`,
    openLinkText: "打开本课活动",
    onOpenCourse: (courseId, clazzId) => openTab(courseActiveListUrl(courseId, clazzId)),
    buildList: (items, showCourse) => buildTaskList(items, courseNameMap, showCourse, opts),
    bodyLabel: "任务"
  });
}

function renderTasks(tasks, onlyPending, onlySubmittable, courseNameMap = {}, mode = "deadline-asc", opts = {}) {
  return renderList({
    kind: "task", kindLabel: "任务", items: tasks,
    onlyPending, onlySubmittable, courseNameMap, mode, opts,
    appendBody: (content, list) => appendTaskBody(content, list, courseNameMap, mode, opts)
  });
}

// 渲染列表公共主体（作业/考试同构）：隐藏/未完成/可提交过滤、查询与课程过滤、空态四分支、追加列表主体。
// kind: "work" | "exam"（决定 hiddenStore 键与日志 context 回退值）；kindLabel: "作业"/"考试"（空态文案）。
// appendBody(content, list, extra) 负责生成并追加列表主体；extra 为调用方透传对象（考试版携带 examDesktopMaps）。
function renderList({ kind, kindLabel, items, onlyPending, onlySubmittable, courseNameMap, mode, opts = {}, extra, appendBody }) {
  const content = $("#content");
  content.innerHTML = "";

  const isHiddenView = opts.context === "hidden";
  let list = items.slice();
  if (isHiddenView) {
    // 「已隐藏」视图：只保留隐藏集合中的项；「仅看未完成/可提交」在此没有语义，不做过滤
    list = list.filter(it => hiddenStore.hasItem(kind, it));
  } else {
    list = list.filter(it => !hiddenStore.has(kind, it));
    if (onlyPending) list = list.filter(it => isPendingItem(it));
    if (onlySubmittable) list = list.filter(it => isActionableItem(it));
  }
  list = applyQueryAndCourse(list, courseNameMap);
  log("渲染" + kindLabel + "列表: context=" + (isHiddenView ? "hidden" : kind) + ", 条目 " + list.length + " 个, 排序 " + mode);

  if (list.length === 0) {
    if (hasQueryOrCourse()) {
      content.appendChild(el("div", { class: "empty" }, emptyFilterNodes(kindLabel)));
    } else if (isHiddenView) {
      // 空态引导：告知用户隐藏入口
      content.appendChild(el("div", { class: "empty" }, [
        el("div", { class: "empty-title", text: "暂无已隐藏的" + kindLabel }),
        el("div", { class: "empty-tip", text: "右键" + kindLabel + "可以将其隐藏" })
      ]));
    } else {
      const hiddenCount = hiddenStore.size(kind);
      const courseHidden = items.some(it => hiddenStore.hasCourse(itemCourseKey(it)));
      if (hiddenCount || courseHidden) {
        // 条目被全部隐藏时，引导用户去「已隐藏」页签找回
        content.appendChild(el("div", { class: "empty" }, [
          el("div", { class: "empty-title", text: "没有找到" + kindLabel }),
          el("div", { class: "empty-tip", text: courseHidden
            ? "部分课程已隐藏，可在「已隐藏」中恢复课程"
            : `已隐藏 ${hiddenCount} 个${kindLabel}，可在「已隐藏」中查看` })
        ]));
      } else {
        content.appendChild(el("div", { class: "empty", text: "没有找到" + kindLabel }));
      }
    }
    return [];
  }

  appendBody(content, list, extra);
  return list;
}

// 渲染作业列表：mode 为 default 时按课程分组，否则全局按截止时间扁平排序。
// opts.context 默认 "work"（过滤已隐藏项，等价旧行为）；"hidden" 时只展示已隐藏项。
function renderWorks(works, onlyPending, onlySubmittable, courseNameMap = {}, mode = "deadline-asc", opts = {}) {
  return renderList({
    kind: "work", kindLabel: "作业", items: works,
    onlyPending, onlySubmittable, courseNameMap, mode, opts,
    appendBody: (content, list) => appendWorkBody(content, list, courseNameMap, mode, opts)
  });
}

// 按 courseId_clazzId 将条目分组成 Map（保持首次出现顺序），组对象含 course/courseId/clazzId/list。
// courseSource 返回组头课程名的回退值（取组内首条的值）：作业版取条目 course 字段，考试版传空串保持原回退行为。
function groupByCourse(list, courseSource) {
  const groups = new Map();
  for (const it of list) {
    const key = `${it.courseId}_${it.clazzId}`;
    if (!groups.has(key)) groups.set(key, { course: courseSource ? courseSource(it) : undefined, courseId: it.courseId, clazzId: it.clazzId, list: [] });
    groups.get(key).list.push(it);
  }
  return groups;
}

// 列表主体公共实现（按课程分组 / 扁平排序），appendWorkBody/appendExamBody 的同构部分。
// opts.flatHeader === false 时不输出扁平模式的总标题（「已隐藏」页签使用自绘的分节标题）。
// hooks 参数化两版的已确认差异：
// - courseSource: 条目 → 组头课程名回退值（work 为 item.course，exam 为空串）
// - countText(g): 组头计数文案（exam 版附加「· 电脑版N」后缀，work 版没有）
// - openLinkText / onOpenCourse: 组头「打开集合页」链接文案与点击回调（openCourseList/openExamCourseList）
// - buildList(items, showCourse): 条目列表构建（buildWorkList/buildExamList，courseNameMap/opts 经闭包携带）
// - bodyLabel: 扁平模式总标题中的「作业/考试」字样
function appendGroupedList(container, list, courseNameMap, mode, opts, hooks) {
  const { courseSource, countText, openLinkText, onOpenCourse, buildList, bodyLabel } = hooks;
  // 默认顺序：保留按课程分组展示
  if (mode === SORT_DEFAULT) {
    const groups = groupByCourse(list, courseSource);

    for (const g of groups.values()) {
      const name = courseLabel(g.courseId, g.clazzId, g.course, courseNameMap);
      const header = el("div", { class: "course-header" }, [
        el("span", { class: "course-name", text: name, title: "右键管理课程" }),
        el("span", { class: "course-count", text: countText(g) }),
        el("a", { class: "course-open", href: "#", text: openLinkText })
      ]);
      header.addEventListener("contextmenu", e => showCourseMenu(e, g, name));
      header.querySelector(".course-open").addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenCourse(g.courseId, g.clazzId, g.list[0]);
      });

      container.appendChild(el("div", { class: "course-group" }, [header, buildList(g.list, false)]));
    }
    return;
  }

  // 按截止时间：打散课程分组，全部条目扁平排列
  const sorted = sortByDeadline(list, mode);
  const bodyList = buildList(sorted, true);
  if (opts.flatHeader === false) {
    container.appendChild(bodyList);
    return;
  }
  const sortLabel = mode === SORT_DESC ? "截止最晚优先" : "截止最早优先";
  const header = el("div", { class: "course-header" }, [
    el("span", { class: "course-name", text: `${opts.context === "hidden" ? "已隐藏" + bodyLabel : "全部" + bodyLabel} · ${sortLabel}` }),
    el("span", { class: "course-count", text: `${sorted.length} 项` })
  ]);
  container.appendChild(el("div", { class: "course-group" }, [header, bodyList]));
}

// 生成作业列表主体（按课程分组 / 扁平排序）并追加到 container，供「作业」与「已隐藏」两个页签复用。
function appendWorkBody(container, list, courseNameMap, mode, opts = {}) {
  appendGroupedList(container, list, courseNameMap, mode, opts, {
    courseSource: w => w.course,
    countText: g => `${g.list.length} 项`,
    openLinkText: "打开本课集合页",
    onOpenCourse: openCourseList,
    buildList: (items, showCourse) => buildWorkList(items, courseNameMap, showCourse, opts),
    bodyLabel: "作业"
  });
}

// 构建考试列表 DOM；showCourse 为 true 时在条目内显示课程名（扁平排序模式）。
// opts.context === "hidden" 时为「已隐藏」视图：条目附加「恢复」按钮，右键菜单为「取消隐藏」。
// examDesktopMaps: { [courseId_clazzId]: { [examId]: desktopUrl } }
function buildExamList(items, courseNameMap, examDesktopMaps, showCourse, opts = {}) {
  const isHiddenView = opts.context === "hidden";
  const ul = el("ul", { class: "work-list" });
  for (const e of items) {
    const courseKey = `${e.courseId}_${e.clazzId}`;
    const courseMap = examDesktopMaps[courseKey] || {};
    const desktopUrl = courseMap[e.examId] || "";
    const hasDesktop = !!desktopUrl;
    const isExamListLink = /exam-list/.test(desktopUrl);

    const labelText = e.expired ? "已过期" : (hasDesktop ? "电脑版" : "手机版");
    const children = buildItemChildren(e, courseNameMap, showCourse, {
      text: labelText,
      style: e.expired ? "" : `color:var(--${hasDesktop ? "link-type-pc" : "link-type-phone"})`,
      title: e.expired
        ? "已过期，无法进入"
        : hasDesktop
          ? (isExamListLink ? "未交卷：打开本课电脑版考试集合页，在页内点击「进入考试」" : "打开电脑版查看试卷")
          : "打开手机版页面"
    });

    const li = addHiddenControls(e, "exam", { children, isHiddenView, idKey: "examId" });
    const linkTypeEl = li.querySelector(".work-link-type");
    if (linkTypeEl) linkTypeEl.dataset.orig = labelText;
    li.addEventListener("click", () => {
      if (e.expired) return;
      openExam(e, courseMap[e.examId]);
    });
    ul.appendChild(li);
  }
  return ul;
}

// 渲染考试列表：mode 为 default 时按课程分组，否则全局按截止时间扁平排序。
// opts.context 默认 "exam"（过滤已隐藏项）；"hidden" 时只展示已隐藏项。
function renderExams(exams, onlyPending, onlySubmittable, courseNameMap = {}, examDesktopMaps = {}, mode = "deadline-asc", opts = {}) {
  return renderList({
    kind: "exam", kindLabel: "考试", items: exams,
    onlyPending, onlySubmittable, courseNameMap, mode, opts,
    extra: { examDesktopMaps },
    appendBody: (content, list, extra) => appendExamBody(content, list, courseNameMap, extra.examDesktopMaps, mode, opts)
  });
}

// 生成考试列表主体（按课程分组 / 扁平排序）并追加到 container，供「考试」与「已隐藏」两个页签复用。
function appendExamBody(container, list, courseNameMap, examDesktopMaps, mode, opts = {}) {
  appendGroupedList(container, list, courseNameMap, mode, opts, {
    courseSource: () => "",
    countText: g => {
      const courseMap = examDesktopMaps[`${g.courseId}_${g.clazzId}`] || {};
      return `${g.list.length} 项 · 电脑版${Object.keys(courseMap).length}`;
    },
    openLinkText: "打开本课考试集合页",
    onOpenCourse: openExamCourseList,
    buildList: (items, showCourse) => buildExamList(items, courseNameMap, examDesktopMaps, showCourse, opts),
    bodyLabel: "考试"
  });
}

function appendHiddenCourses(container, courses, names) {
  for (const item of courses) {
    const name = courseLabel(item.courseId, item.clazzId, item.course, names);
    const restore = el("button", { class: "btn small restore-btn", type: "button", text: "恢复课程" });
    const row = el("div", { class: "course-header" }, [
      el("span", { class: "course-name", text: name }),
      el("span", { class: "course-count", text: "班级 " + item.clazzId }),
      restore
    ]);
    restore.addEventListener("click", () => {
      if (hiddenStore.restoreCourse(itemCourseKey(item))) render();
    });
    row.addEventListener("contextmenu", e => showCourseMenu(e, item, name));
    container.appendChild(row);
  }
}

// 整课隐藏不展开成条目。原先单独隐藏的条目仍可独立管理。
function renderHidden(courseNameMap, examDesktopMaps, mode) {
  const content = $("#content");
  content.innerHTML = "";

  const hiddenCourses = applyQueryAndCourse(hiddenStore.courses(), courseNameMap);
  const hiddenItems = (kind, names) => applyQueryAndCourse(
    PIPELINES[kind].items.filter(it => hiddenStore.hasItem(kind, it)), names);
  const hiddenChapters = hiddenItems("chapter", chapterNameMap);
  const hiddenWorks = hiddenItems("work", courseNameMap);
  const hiddenExams = hiddenItems("exam", courseNameMap);
  const hiddenTasks = hiddenItems("task", taskNameMap);
  const total = hiddenCourses.length + hiddenWorks.length + hiddenChapters.length + hiddenExams.length + hiddenTasks.length;
  log("渲染已隐藏列表:", total, "项, 排序", mode);

  if (!total) {
    if (hasQueryOrCourse()) {
      content.appendChild(el("div", { class: "empty" }, emptyFilterNodes("已隐藏条目")));
    } else {
      // 空态引导：告知用户隐藏入口
      content.appendChild(el("div", { class: "empty" }, [
        el("div", { class: "empty-title", text: "暂无已隐藏的条目" }),
        el("div", { class: "empty-tip", text: "右键课程名或条目可以将其隐藏" })
      ]));
    }
    return 0;
  }

  const sections = [
    {
      label: "已隐藏课程",
      count: hiddenCourses.length,
      build: c => appendHiddenCourses(c, hiddenCourses, courseNameMap)
    },
    {
      label: "已隐藏作业",
      count: hiddenWorks.length,
      build: c => appendWorkBody(c, hiddenWorks, courseNameMap, mode, { context: "hidden", flatHeader: false })
    },
    {
      label: "已隐藏章节作业",
      count: hiddenChapters.length,
      build: c => appendChapterBody(c, hiddenChapters, chapterNameMap, { context: "hidden" })
    },
    {
      label: "已隐藏考试",
      count: hiddenExams.length,
      build: c => appendExamBody(c, hiddenExams, courseNameMap, examDesktopMaps, mode, { context: "hidden", flatHeader: false })
    },
    {
      label: "已隐藏任务",
      count: hiddenTasks.length,
      build: c => appendTaskBody(c, hiddenTasks, taskNameMap, mode, { context: "hidden", flatHeader: false })
    }
  ];

  for (const s of sections) {
    if (!s.count) continue;
    content.appendChild(el("div", { class: "hidden-section-title" }, [
      el("span", { class: "hidden-section-name", text: s.label }),
      el("span", { class: "hidden-section-count", text: `${s.count} 项` })
    ]));
    s.build(content);
  }
  return total;
}

// 打开单个考试：优先电脑版，回退手机版（过期条目在 buildExamList 的点击处已拦截）
function openExam(exam, desktopUrl) {
  openTab(desktopUrl || exam.rawUrl);
  track("feature_used", { feature: "open_exam" });
}

// 打开某课电脑版考试集合页
async function openExamCourseList(courseId, clazzId) {
  try {
    const midHtml = await getMiddlePage(courseId, clazzId);
    const examEnc = /id="examEnc"[^>]*value="([^"]+)"/.exec(midHtml || "");
    if (!examEnc) { alert("无法获取该课考试入口"); return; }
    const cpi = /id="cpi"[^>]*value="([^"]+)"/.exec(midHtml) || [];
    const url = examListUrl(courseId, clazzId, { cpi: cpi[1] || "", enc: examEnc[1] });
    openTab(url);
  } catch (err) {
    alert("打开考试集合页失败：" + err.message);
  }
}

// 打开单个作业：优先电脑版链接，失败回退手机版
async function openWork(w, li) {
  if (li._opening) return;
  li._opening = true;
  const typeLabel = $(".work-link-type", li);
  // 从 dataset 读取 buildWorkList 渲染时写入的初始文案，避免跨函数硬编码
  const orig = typeLabel.dataset.orig || (w.expired ? "已过期" : "待打开");
  // 1.5s 内重复点击同一条目：先清掉上一轮遗留的恢复定时器，避免它覆盖本轮「获取中…」
  if (typeLabel._restoreTimer) clearTimeout(typeLabel._restoreTimer);
  typeLabel.textContent = "获取中…";
  typeLabel.style.color = "var(--accent)";
  try {
    const map = await getDesktopWorkMap(w.courseId, w.clazzId);
    const url = map[w.workId];
    if (url) {
      typeLabel.textContent = "电脑版";
      typeLabel.style.color = "var(--link-type-pc)";
      openTab(url);
      track("feature_used", { feature: "open_work" });
    } else {
      typeLabel.textContent = "手机版";
      typeLabel.style.color = "var(--link-type-phone)";
      log("⚠ 课程集合页无该作业电脑版链接 workId=" + w.workId + "，回退手机版");
      openTab(w.rawUrl);
      track("feature_used", { feature: "open_work" });
    }
  } catch (err) {
    typeLabel.textContent = "手机版";
    typeLabel.style.color = "var(--link-type-phone)";
    log("✗ 打开电脑版失败:", err.message, "回退手机版");
    openTab(w.rawUrl);
    track("feature_used", { feature: "open_work" });
  } finally {
    li._opening = false;
    // 成功命中电脑版时保留「电脑版」标签不再恢复；其余路径 1.5s 后恢复原文案
    if (typeLabel.textContent !== "电脑版") {
      typeLabel._restoreTimer = setTimeout(() => {
        // 守卫：新一轮点击的「获取中…」或已成功的「电脑版」不被旧定时器覆盖
        if (typeLabel.textContent !== "获取中…" && typeLabel.textContent !== "电脑版") {
          typeLabel.textContent = orig;
        }
      }, 1500);
    }
  }
}

async function getWorkEnc(courseId, clazzId) {
  const key = `${courseId}_${clazzId}`;
  if (desktopEncCache[key]) return desktopEncCache[key];

  // 轻量路径：只要中间页的 workEnc，不依赖作业链接提取是否成功
  const midHtml = await getMiddlePage(courseId, clazzId);
  if (!midHtml) throw new Error("无法进入课程中间页");
  // 注意：下面这类从 HTML 抠 enc/cpi 的正则与站点页面结构强耦合
  // （本文件同类的还有 cpi/examEnc 的提取），站点改版会静默失效；
  // 排查「电脑版链接全部为空」一类问题时，先人工核对一次页面结构再改这里。
  const workEncMatch = /id="workEnc"[^>]*value="([^"]+)"/.exec(midHtml);
  if (!workEncMatch) throw new Error("中间页未找到 workEnc");
  desktopEncCache[key] = workEncMatch[1];
  return desktopEncCache[key];
}

async function openCourseList(courseId, clazzId) {
  try {
    // 集合页必须带 enc（同 getDesktopWorkMap 内部抓取逻辑），否则会跳登录/报错
    const workEnc = await getWorkEnc(courseId, clazzId);
    const listUrl = cxUrl("https://mooc1.chaoxing.com/mooc2/work/list", {
      courseId, classId: clazzId, enc: workEnc
    });
    openTab(listUrl);
  } catch (err) {
    alert("打开集合页失败：" + err.message);
  }
}

// ============ 版本号 ============

// 从 manifest 读取当前扩展版本号，展示在侧边栏「留言反馈」下方
function renderVersion() {
  const tag = $("#versionTag");
  if (!tag) return;
  const version = getManifestVersion();
  tag.textContent = version ? "v" + version : "版本未知";
  tag.title = "当前扩展版本" + (version ? " v" + version : "");
  log("扩展版本:", version || "(未知)");
}

// ============ 升级日志 ============

const CHANGELOG_URL = "https://ssl.dagongren.tech/changelog.json";
const RELEASE_NOTES_PENDING_KEY = "chaoxing.releaseNotes.pending.v1";
const RELEASE_NOTES_TIMEOUT_MS = 10000;
let releaseNotesPending = null;
let releaseNotesEpoch = 0;
let releaseNotesAbort = null;
let releaseNotesPreviousFocus = null;

function setReleaseNotesStatus(text, isError = false) {
  const status = $("#releaseNotesStatus");
  status.textContent = text;
  status.hidden = !text;
  status.classList.toggle("error", isError);
}

function openReleaseNotesDialog(pending) {
  releaseNotesPending = pending;
  releaseNotesPreviousFocus = document.activeElement;
  $("#releaseNotesRange").textContent = `v${pending.fromVersion} → v${pending.toVersion}`;
  $("#releaseNotesList").replaceChildren();
  $("#releaseNotesRetry").hidden = true;
  $("#releaseNotesClose").textContent = "暂不查看";
  setReleaseNotesStatus("正在加载更新日志…");
  $("#releaseNotesOverlay").hidden = false;
  const container = $(".container");
  if (container) container.inert = true;
  $("#releaseNotesClose").focus();
}

function renderReleaseNotes(releases) {
  const list = $("#releaseNotesList");
  list.replaceChildren();
  for (const release of releases) {
    const items = release.changes.map(text => el("li", { text }));
    list.appendChild(el("section", { class: "release-notes-release" }, [
      el("h3", { class: "release-notes-version", text: "v" + release.version }),
      el("ul", {}, items)
    ]));
  }
  const range = $("#releaseNotesRange");
  range.textContent = `v${releaseNotesPending.fromVersion} → v${releaseNotesPending.toVersion} · ${releases.length} 个版本`;
}

async function loadReleaseNotes() {
  if (!releaseNotesPending) return;
  const pending = releaseNotesPending;
  const epoch = ++releaseNotesEpoch;
  if (releaseNotesAbort) releaseNotesAbort.abort();
  const controller = new AbortController();
  releaseNotesAbort = controller;
  const timeout = setTimeout(() => controller.abort(), RELEASE_NOTES_TIMEOUT_MS);
  $("#releaseNotesRetry").hidden = true;
  setReleaseNotesStatus("正在加载更新日志…");
  try {
    const response = await fetch(CHANGELOG_URL, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const text = await response.text();
    if (text.length > 1000000) throw new Error("更新日志过大");
    const data = JSON.parse(text);
    if (!data || data.schemaVersion !== 1) throw new Error("更新日志格式不受支持");
    const releases = releasesBetween(data.releases, pending.fromVersion, pending.toVersion);
    if (!releases.length) throw new Error("没有本次升级区间的更新日志");
    if (epoch !== releaseNotesEpoch) return;
    renderReleaseNotes(releases);
    setReleaseNotesStatus("");
    $("#releaseNotesClose").textContent = "知道了";
  } catch (e) {
    if (epoch !== releaseNotesEpoch) return;
    log("✗ 更新日志加载失败:", e.name === "AbortError" ? "请求超时或已取消" : e.message);
    setReleaseNotesStatus("暂时无法加载更新日志，请检查网络后重试。", true);
    $("#releaseNotesRetry").hidden = false;
  } finally {
    clearTimeout(timeout);
    if (epoch === releaseNotesEpoch) releaseNotesAbort = null;
  }
}

async function showPendingReleaseNotes() {
  try {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
    const stored = await chrome.storage.local.get(RELEASE_NOTES_PENDING_KEY);
    const pending = stored && stored[RELEASE_NOTES_PENDING_KEY];
    const currentVersion = getManifestVersion();
    if (!pending || !versionParts(pending.fromVersion) || !versionParts(pending.toVersion)) return;
    if (pending.toVersion !== currentVersion || compareVersions(pending.fromVersion, pending.toVersion) >= 0) return;
    openReleaseNotesDialog({ fromVersion: pending.fromVersion, toVersion: pending.toVersion });
    await loadReleaseNotes();
  } catch (e) {
    log("✗ 读取待展示更新日志失败:", e.message);
  }
}

async function closeReleaseNotes() {
  const overlay = $("#releaseNotesOverlay");
  if (!overlay || overlay.hidden) return;
  releaseNotesEpoch++;
  if (releaseNotesAbort) releaseNotesAbort.abort();
  releaseNotesAbort = null;
  overlay.hidden = true;
  releaseNotesPending = null;
  const container = $(".container");
  if (container) container.inert = false;
  if (releaseNotesPreviousFocus && releaseNotesPreviousFocus.isConnected) releaseNotesPreviousFocus.focus();
  releaseNotesPreviousFocus = null;
  try {
    await chrome.storage.local.remove(RELEASE_NOTES_PENDING_KEY);
  } catch (e) {
    log("✗ 清除待展示更新日志失败:", e.message);
  }
}

function setupReleaseNotes() {
  const overlay = $("#releaseNotesOverlay");
  if (!overlay) return;
  $("#releaseNotesClose").addEventListener("click", closeReleaseNotes);
  $("#releaseNotesRetry").addEventListener("click", loadReleaseNotes);
  overlay.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeReleaseNotes();
      return;
    }
    if (e.key !== "Tab") return;
    const buttons = $$("button:not([disabled]):not([hidden])", overlay);
    if (!buttons.length) return;
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}

// ============ 高级页签解锁 ============

// 「高级」页签默认隐藏（普通用户用不到），只有连续点击左下角版本号 5 次才显示。
// 版本号刻意保持纯文本外观：不加 cursor:pointer、不加 hover 高亮、不做按钮样式，
// 避免被当成可点按钮误触。
const ADVANCED_CLICKS_NEEDED = 5;
// 两次点击间隔超过该值就重新计数，防止零散点击跨会话凑满 5 次而意外解锁
const ADVANCED_CLICK_RESET_MS = 1500;

let advancedClickCount = 0;
let advancedClickAt = 0;
let advancedUnlocked = false;

// 显示「高级」页签（不自动跳转，避免误触后被弹到调试页）
function revealAdvancedTab() {
  const li = $("#navAdvanced");
  if (li) li.style.display = "";
  setStatus("已显示「高级」页签");
  log("高级页签已显示（连续点击版本号）");
}

function setupAdvancedUnlock() {
  const tag = $("#versionTag");
  if (!tag) return;
  tag.addEventListener("click", () => {
    if (advancedUnlocked) return;
    const now = Date.now();
    advancedClickCount = (now - advancedClickAt > ADVANCED_CLICK_RESET_MS) ? 1 : advancedClickCount + 1;
    advancedClickAt = now;
    if (advancedClickCount < ADVANCED_CLICKS_NEEDED) return;
    advancedUnlocked = true;
    advancedClickCount = 0;
    revealAdvancedTab();
  });
}

// ============ 主流程 ============

// 两条数据链路（work=作业 / exam=考试）的 per-kind 状态与配置，统一收敛于 PIPELINES
//（原先以十来个零散的顶层变量 / 常量分别维护，现按 kind 合并）。
//   items        列表数据
//   loaded       「已加载」标记：不能用数组长度判断（空列表同样是加载成功），
//                否则空数据会反复触发同一请求，等于把高频调用又请回来。
//   inflight     各链路的在途 Promise：连点刷新 / 反复切页签时复用同一请求（并发去重）
//   flags        在途请求的语义：后台刷新不弹登录框，期间点了「刷新」则按手动请求处理
//   failure      最近一次加载失败提示，按页签展示
//   ts / source  数据获取时间戳与来源（"cache"=读缓存 / "net"=本次请求所得），
//                用于工具栏右侧「数据/缓存 · Ns 前」提示
//   cacheField   缓存条目中链路专属附加数据的字段名（作业=courseNameMap / 考试=desktopMaps）
//   setExtra     附加数据的落态赋值（写入对应全局状态，applyCache 两链路共用）
const PIPELINES = {
  work: {
    label: "作业",
    cacheKey: "chaoxing.cache.works.v1",
    loadingText: "正在逐科目检查作业…",
    trackFeature: "fetch_works",
    cacheField: "courseNameMap",
    setExtra: v => { courseNameMap = v; },
    items: [],
    loaded: false,
    inflight: null,
    flags: { silent: false, force: false },
    ts: 0,
    source: ""
  },
  chapter: {
    label: "章节作业",
    cacheKey: "chaoxing.cache.chapters.v1",
    loadingText: "正在逐科目检查章节作业…",
    cacheField: "chapterNameMap",
    setExtra: v => { chapterNameMap = v; },
    items: [],
    loaded: false,
    inflight: null,
    flags: { silent: false, force: false },
    ts: 0,
    source: ""
  },
  exam: {
    label: "考试",
    cacheKey: "chaoxing.cache.exams.v1",
    loadingText: "正在逐科目检查考试…",
    trackFeature: "fetch_exams",
    cacheField: "desktopMaps",
    setExtra: v => { examDesktopMaps = v; },
    items: [],
    loaded: false,
    inflight: null,
    flags: { silent: false, force: false },
    ts: 0,
    source: ""
  },
  task: {
    label: "任务",
    cacheKey: "chaoxing.cache.tasks.v3",
    loadingText: "正在逐科目检查任务…",
    trackFeature: "fetch_tasks",
    cacheField: "taskNameMap",
    setExtra: v => { taskNameMap = v; },
    items: [],
    loaded: false,
    inflight: null,
    flags: { silent: false, force: false },
    ts: 0,
    source: ""
  }
};

let courseNameMap = {};
let chapterNameMap = {};
let taskNameMap = {};
let examDesktopMaps = {};

// 数据指纹：静默刷新前后逐字段比较（相同则跳过重绘、保留滚动位置）。
// idField 为 workId / examId；extraOf 为条目级附加字段（考试附电脑版链接），
// extraHash 为全局附加串（作业附课程名映射的 JSON）。
function fingerprintItems(items, idField, { extraOf = null, extraHash = "" } = {}) {
  const body = items.map(it =>
    [
      it.courseId, it.clazzId, it[idField], it.status, it.expired ? 1 : 0,
      it.title, it.deadline, it.rawUrl, it.course, it.typeLabel, it.openKind, it.completion,
      extraOf ? extraOf(it) : ""
    ].join("\t")
  ).join("\n");
  return extraHash ? body + "\n#" + extraHash : body;
}

// 考试条目的电脑版链接提取（指纹比较共用）：无映射时为空串
const examDesktopOf = maps => e => ((maps || {})[itemCourseKey(e)] || {})[e.examId] || "";

// 正在阻塞加载的链路集合：两条链路并存时，全部结束才撤掉遮罩
const activeLoads = new Set();

// 静默刷新计数：>0 时显示「正在刷新数据中…」胶囊
let silentRefreshing = 0;

// 当前激活的 tab："work" | "exam" | "hidden" | "advanced"
let activeTab = "work";

// 当前排序方式："deadline-asc" | "deadline-desc" | "default"
let sortMode = "deadline-asc";

// 课程筛选项：下拉重建前先记在这里，避免数据未到时把偏好冲掉
let preferredCourseKey = "";

// ---------- 界面偏好（筛选 / 排序 / 页签，localStorage 持久化） ----------

// 刷新或重新打开后仍保留「仅看未完成」「仅看可提交」、排序方式和当前页签。
// 「高级」页签不持久化（默认隐藏，需连点版本号解锁）。
const UI_PREFS_KEY = "chaoxing.uiPrefs.v1";
const VALID_SORT = new Set(["deadline-asc", "deadline-desc", "default"]);
const VALID_TAB = new Set([...KINDS, "hidden"]);

function readUiPrefs() {
  return readJsonStorage(UI_PREFS_KEY, {
    label: "界面偏好读取失败",
    validate: obj => {
      if (obj && typeof obj === "object" && !Array.isArray(obj)) return true;
      log("⚠ 界面偏好格式异常，已忽略");
      return false;
    }
  });
}

function writeUiPrefs() {
  // 无需外层 try/catch：readUiPrefs/writeJsonStorage 内部自带降级，DOM 读取均为空值安全访问
  const sortEl = $("#sortSelect");
  const pendingEl = $("#onlyPending");
  const subEl = $("#onlySubmittable");
  const courseEl = $("#courseSelect");
  const searchEl = $("#searchInput");
  const payload = {
    onlyChapterJobs: $("#onlyChapterJobs").checked,
    onlyPending: !!(pendingEl && pendingEl.checked),
    onlySubmittable: !!(subEl && subEl.checked),
    sortMode: (sortEl && VALID_SORT.has(sortEl.value)) ? sortEl.value : "deadline-asc",
    activeTab: VALID_TAB.has(activeTab) ? activeTab : "work",
    courseKey: preferredCourseKey || ((courseEl && courseEl.value) || ""),
    searchQuery: searchEl ? searchEl.value : ""
  };
  // 停留在「高级」时不改写页签，避免刷新后落到作业页
  const prev = readUiPrefs();
  if (!VALID_TAB.has(activeTab)) {
    if (prev && VALID_TAB.has(prev.activeTab)) payload.activeTab = prev.activeTab;
  }
  // fxOff 由 app.fx.js（点击特效开关）读写同一键，这里原样保留，避免覆盖
  if (prev && prev.fxOff === true) payload.fxOff = true;
  writeJsonStorage(UI_PREFS_KEY, payload, { label: "界面偏好写入失败（本次会话仍生效）" });
}

function applyUiPrefs() {
  const prefs = readUiPrefs();
  if (!prefs) return;
  const pendingEl = $("#onlyPending");
  const subEl = $("#onlySubmittable");
  const sortEl = $("#sortSelect");
  $("#onlyChapterJobs").checked = prefs.onlyChapterJobs === true;
  if (pendingEl && typeof prefs.onlyPending === "boolean") pendingEl.checked = prefs.onlyPending;
  if (subEl && typeof prefs.onlySubmittable === "boolean") subEl.checked = prefs.onlySubmittable;
  if (sortEl && VALID_SORT.has(prefs.sortMode)) {
    sortEl.value = prefs.sortMode;
    sortMode = prefs.sortMode;
  }
  if (VALID_TAB.has(prefs.activeTab)) {
    activeTab = prefs.activeTab;
    $$(".tab").forEach(b => {
      const selected = b.dataset.type === activeTab;
      b.classList.toggle("active", selected);
      b.setAttribute("aria-pressed", String(selected));
    });
  }
  const searchEl = $("#searchInput");
  if (searchEl && typeof prefs.searchQuery === "string") searchEl.value = prefs.searchQuery;
  if (typeof prefs.courseKey === "string") {
    preferredCourseKey = prefs.courseKey;
    const courseEl = $("#courseSelect");
    if (courseEl && prefs.courseKey) {
      if (![...courseEl.options].some(o => o.value === prefs.courseKey)) {
        courseEl.appendChild(el("option", { value: prefs.courseKey, text: "已选课程" }));
      }
      courseEl.value = prefs.courseKey;
    }
  }
  log("恢复界面偏好: onlyPending=" + !!(pendingEl && pendingEl.checked) +
    " onlySubmittable=" + !!(subEl && subEl.checked) +
    " sortMode=" + sortMode + " activeTab=" + activeTab +
    " courseKey=" + (preferredCourseKey || "(全部)") +
    " search=" + (searchEl ? searchEl.value : ""));
}

// ---------- 遮罩 / 静默刷新提示 ----------

// 加载遮罩：text 省略时沿用上一次文案
function setLoading(on, text) {
  const box = $("#loading");
  if (!box) return;
  if (text) $("#loadingText").textContent = text;
  box.style.display = on ? "flex" : "none";
}

function setLoadingFor(kind, on) {
  if (on) {
    activeLoads.add(kind);
    setLoading(true, PIPELINES[kind].loadingText);
  } else {
    activeLoads.delete(kind);
    if (!activeLoads.size) setLoading(false);
  }
}

// 后台静默刷新提示（数据已在屏幕上，只是正在悄悄取新数据，不阻塞操作）
function setRefreshPill(on) {
  silentRefreshing = Math.max(0, silentRefreshing + (on ? 1 : -1));
  const pill = $("#refreshPill");
  if (pill) pill.style.display = silentRefreshing > 0 ? "flex" : "none";
}

// ---------- 本地缓存 ----------

const CACHE_TTL_MS = 90000;
// 缓存键与遮罩/标签文案等 per-kind 配置见 PIPELINES[kind].cacheKey。
// MV3 扩展页面同源可用 localStorage，沿用 hiddenStore 的思路：不新增 storage 权限。

// 缓存结构（作业与考试各自独立、各自计时）：
//   work: { ts, items: WorkItem[], courseNameMap }
//   exam: { ts, items: ExamItem[], desktopMaps }
// 读写全部 try/catch：解析失败或存储不可用时降级为"不缓存"，不阻塞渲染。
function readCache(kind) {
  return readJsonStorage(PIPELINES[kind].cacheKey, {
    label: PIPELINES[kind].label + "缓存读取失败",
    validate: obj => {
      if (obj && typeof obj === "object" && typeof obj.ts === "number" && Array.isArray(obj.items)) return true;
      log("⚠ " + PIPELINES[kind].label + "缓存格式异常，已忽略");
      return false;
    }
  });
}

function writeCache(kind, payload) {
  writeJsonStorage(PIPELINES[kind].cacheKey, { ts: Date.now(), ...payload }, { label: PIPELINES[kind].label + "缓存写入失败（本次会话仍生效）" });
}

const cacheAgeMs = entry => (entry && typeof entry.ts === "number" ? Date.now() - entry.ts : Infinity);
const isCacheFresh = entry => {
  const age = cacheAgeMs(entry);
  return Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS;
};

// 缓存里的 remainMs 会随时间变旧，统一由 deadline 反推，
// 保证剩余时间文案、「仅看未完成」筛选与截止排序始终准确。
function rehydrateItems(items) {
  const now = Date.now();
  for (const it of items) {
    if (typeof it.deadline !== "number") continue;
    it.remainMs = it.deadline - now;
    if (it.remainMs <= 0) {
      it.expired = true;
      if (it.status === "进行中") it.status = "已结束";
    }
  }
  return items;
}

// 把缓存装载为当前状态（同时把该链路标记为已加载）。
// 附加数据（作业=课程名映射 / 考试=电脑版链接映射）的字段名与落态由 PIPELINES[kind] 配置。
function applyCache(kind, entry) {
  const P = PIPELINES[kind];
  P.items = rehydrateItems(entry.items);
  const extra = entry[P.cacheField];
  if (extra && typeof extra === "object") P.setExtra(extra);
  P.loaded = true;
  P.ts = entry.ts;
  P.source = "cache";
  hiddenStore.migrateBareIds(kind, P.items);
}

// ---------- 工具栏右侧的数据时间提示 ----------

let hintTimer = null;

// 当前页签展示的数据来源：已隐藏页取作业、考试与任务里最旧的一份
function hintInfo() {
  const oldest = tabKinds(activeTab).map(k => PIPELINES[k]).filter(p => p.loaded).sort((a, b) => a.ts - b.ts)[0];
  return oldest ? { ts: oldest.ts, src: oldest.source } : null;
}

function updateDataHint() {
  const node = $("#cacheHint");
  if (!node) return;
  const info = activeTab === "advanced" ? null : hintInfo();
  if (!info || !info.ts) { node.style.display = "none"; return; }
  const age = Date.now() - info.ts;
  const fresh = age >= 0 && age < CACHE_TTL_MS;
  node.style.display = "inline-flex";
  node.classList.toggle("stale", !fresh);
  node.textContent = `${info.src === "cache" ? "缓存" : "数据"} · ${formatAgo(age)}` + (fresh ? "" : " · 建议刷新");
  node.title = `${info.src === "cache" ? "缓存数据" : "数据"}获取于 ${new Date(info.ts).toLocaleTimeString()}，已过 ${formatAgo(age)}` +
    (fresh ? "（90 秒内再次打开不会重复请求）" : "，点「刷新」可立即更新");
}

let hintTimerWanted = false; // 提示需要秒级刷新（切到「高级」页签即置 false）

// 秒数实时递增；只在提示可见时运行，切到「高级」页签即停
function startHintTimer() {
  hintTimerWanted = true;
  // 页面隐藏时暂不启动，由 visibilitychange 恢复可见后按需重启
  if (hintTimer || document.hidden) return;
  hintTimer = setInterval(updateDataHint, 1000);
}

function stopHintTimer() {
  hintTimerWanted = false;
  if (hintTimer) {
    clearInterval(hintTimer);
    hintTimer = null;
  }
}

// 页面不可见（切走标签页/最小化）时挂起秒级定时器，恢复可见且需要时重启，避免后台空转
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (hintTimer) {
      clearInterval(hintTimer);
      hintTimer = null;
    }
  } else if (hintTimerWanted && !hintTimer) {
    hintTimer = setInterval(updateDataHint, 1000);
  }
});

// ---------- 数据链路：作业 / 考试（按需加载 + 并发去重 + 缓存） ----------

// ensureWorks / ensureExams 的公共骨架（两链路除参数化差异外逐行同构）：
//   force（手动刷新）→ 绕过缓存；缓存新鲜 → 直接用缓存、0 请求；
//   缓存过期 → 先渲染旧数据（页面秒开）再后台静默刷新；无缓存 → 弹遮罩加载。
// 缓存装载已由 PIPELINES[kind].cacheField/setExtra 配置化（applyCache 两链路共用）；
// hooks 仅剩 fetchAndApply：发请求 + 落态 + writeCache + 成功日志，返回 same（去重比较键与成对
// apply 逻辑各自不同）。work 侧含电脑版链接缓存清理与课程名回退，
// exam 侧含 buildAllExamDesktopMaps，差异都收在各自闭包内。
function createEnsure(kind, { fetchAndApply }) {
  const P = PIPELINES[kind];
  return async function ensure({ force = false, silent = false } = {}) {
    if (P.inflight) {
      if (force) {
        P.flags.force = true;
        log(P.label + "链路已在途，已记为强制刷新（失败时仍提示，不另发请求）");
      } else {
        log(P.label + "链路已在途，复用同一请求（去重）");
      }
      return P.inflight;
    }
    if (force) {
      log("强制刷新" + P.label + "（绕过缓存）");
    } else {
      const entry = readCache(kind);
      if (isCacheFresh(entry)) {
        applyCache(kind, entry);
        log("✓ " + P.label + "命中新鲜缓存（" + formatAgo(cacheAgeMs(entry)) + "），本次不请求");
        render();
        if (P.trackFeature) track("feature_used", { feature: P.trackFeature });
        return;
      }
      if (entry) {
        applyCache(kind, entry);
        log("↻ " + P.label + "缓存已过期（" + formatAgo(cacheAgeMs(entry)) + "），先渲染旧数据并后台静默刷新");
        render();
        silent = true;
      }
    }

    P.flags = { silent, force };
    P.inflight = (async () => {
      if (silent) setRefreshPill(true);
      else setLoadingFor(kind, true);
      P.failure = "";
      try {
        const same = await fetchAndApply({ silent });
        if (tabKinds(activeTab).includes(kind)) hideLoginCard();
        if (P.trackFeature) track("feature_used", { feature: P.trackFeature });
        if (same) {
          log(P.label + "数据无变化，跳过重绘（保留滚动位置）");
          updateDataHint();
        } else {
          render({ preserveScroll: silent });
        }
      } catch (err) {
        // 失败不覆盖已有数据与缓存，按页签提示，避免另一条链路成功后清掉错误。
        const treatAsForce = force || P.flags.force;
        if (await handleLoginFailure(err, { kind, silent, loaded: P.loaded, treatAsForce, label: P.label })) return;
        log("✗ " + P.label + "加载失败:", err.message);
        P.failure = requestErrorMessage(err);
        if (checkingWebLogin && tabKinds(activeTab).includes(kind)) setLoginError(P.failure);
        if (!diagnosedCxErrors.has(err)) track("error", { error: "request_failed" });
      } finally {
        P.inflight = null;
        P.flags = { silent: false, force: false };
        if (silent) setRefreshPill(false);
        else setLoadingFor(kind, false);
        syncLoadErrors();
      }
    })();
    return P.inflight;
  };
}

// 确保作业数据就绪
const ensureWorks = createEnsure("work", {
  async fetchAndApply({ silent }) {
    // 真正发请求前才清电脑版链接缓存，避免沿用过期 enc/会话（读缓存时不清）
    for (const k of Object.keys(desktopCache)) delete desktopCache[k];
    for (const k of Object.keys(desktopEncCache)) delete desktopEncCache[k];

    // 课程名与作业聚合页并行（原实现是课程名先串行等待完，白多一个往返）
    const [catalog, workHtml] = await Promise.all([fetchCourseCatalog(), fetchStuWork()]);
    // 目录可能先于作业自动登录返回。仅在明确收到登录页后补查，网络故障不再触发第二轮重试。
    const current = catalog.authRequired && autoLoginOk ? await fetchCourseCatalog() : catalog;
    const items = parseWorks(workHtml);
    const names = workCourseNames(items, current.names, courseNameMap);
    hiddenStore.migrateBareIds("work", items);

    const P = PIPELINES.work;
    const same = silent && P.loaded &&
      fingerprintItems(P.items, "workId", { extraHash: JSON.stringify(courseNameMap) }) ===
      fingerprintItems(items, "workId", { extraHash: JSON.stringify(names) });
    courseNameMap = names;
    P.items = items;
    P.loaded = true;
    P.ts = Date.now();
    P.source = "net";
    writeCache("work", { items, courseNameMap });
    log("作业:", items.length, "个（含截止时间 " + items.filter(w => w.remainMs != null).length + " 个）; 已隐藏: 作业 " + hiddenStore.size("work") + " 个 / 考试 " + hiddenStore.size("exam") + " 个");
    return same;
  }
});

// 确保考试数据就绪（含电脑版链接映射）。语义与 ensureWorks 完全一致。
const ensureExams = createEnsure("exam", {
  async fetchAndApply({ silent }) {
    const exams = await fetchExams();
    // 失败时 fetchExams 抛 NeedLoginError，由 handleLoginFailure 统一处理，不会走到下面
    hiddenStore.migrateBareIds("exam", exams);

    // 静默刷新且某课考试集合及状态没变时复用已有电脑版链接，跳过逐场 302 探测
    const P = PIPELINES.exam;
    const maps = await buildAllExamDesktopMaps(exams, examDesktopMaps, { reuse: silent, prevItems: P.items });
    const same = silent && P.loaded &&
      fingerprintItems(P.items, "examId", { extraOf: examDesktopOf(examDesktopMaps) }) ===
      fingerprintItems(exams, "examId", { extraOf: examDesktopOf(maps) });
    P.items = exams;
    P.loaded = true;
    P.ts = Date.now();
    P.source = "net";
    examDesktopMaps = maps;
    writeCache("exam", { items: exams, desktopMaps: examDesktopMaps });
    log("考试:", exams.length, "个（含截止时间 " + exams.filter(e => e.remainMs != null).length + " 个）");
    return same;
  }
});

// 章节测验独立缓存，整批加载成功后再替换已有列表。
const ensureChapters = createEnsure("chapter", {
  async fetchAndApply({ silent }) {
    const { names, courses } = await fetchCourseCatalog({ tolerateErrors: false });
    if (!courses.length) throw new Error("当前账号未读取到课程，无法检查章节作业。");
    const items = await buildAllChapterWorks(courses);
    const P = PIPELINES.chapter;
    const same = silent && P.loaded && JSON.stringify([P.items, chapterNameMap]) === JSON.stringify([items, names]);
    chapterNameMap = names;
    P.items = items;
    P.loaded = true;
    P.ts = Date.now();
    P.source = "net";
    writeCache("chapter", { items, chapterNameMap });
    log("章节作业:", items.length, "个");
    return same;
  }
});

const ensureTasks = createEnsure("task", {
  async fetchAndApply({ silent }) {
    const { names, courses } = await fetchCourseCatalog({ tolerateErrors: false });
    if (!courses.length) throw new Error("当前账号未读取到课程，无法检查任务。");
    const items = await buildAllTasks(courses);
    hiddenStore.migrateBareIds("task", items);
    const P = PIPELINES.task;
    const same = silent && P.loaded &&
      fingerprintItems(P.items, "taskId", { extraHash: JSON.stringify(taskNameMap) }) ===
      fingerprintItems(items, "taskId", { extraHash: JSON.stringify(names) });
    taskNameMap = names;
    P.items = items;
    P.loaded = true;
    P.ts = Date.now();
    P.source = "net";
    writeCache("task", { items, taskNameMap: names });
    log("任务:", items.length, "个（有效", items.filter(t => !t.expired).length,
      "; 已提交/回复", items.filter(t => t.completion === "done").length,
      "; 状态未知", items.filter(t => t.completion === "unknown").length, "）");
    return same;
  }
});

// 打开页面：按上次保存的页签加载对应数据（作业 / 考试 / 任务 / 已隐藏）。
// 90 秒内命中缓存时 ensureWorks/ensureExams 会直接返回，全程 0 请求。
async function bootstrap() {
  if (setupAgreement()) return; // 未同意：遮罩已弹出，禁止 track / render / 拉数据
  continueBootstrap();
}

// 已隐藏页只加载有隐藏记录的类型，避免每次打开都逐课扫描章节和课堂任务。
function tabKinds(tab) {
  if (tab === "hidden") return KINDS.filter(k => hiddenStore.size(k) > 0);
  return KINDS.includes(tab) ? [tab] : [];
}

async function ensureForTab(tab, { force = false } = {}) {
  if (!agreedStarted) return;
  const loaders = { work: ensureWorks, chapter: ensureChapters, exam: ensureExams, task: ensureTasks };
  for (const kind of tabKinds(tab)) {
    if (force || !PIPELINES[kind].loaded) await loaders[kind]({ force });
    if (tab !== activeTab || $("#loginCard").style.display === "flex") break;
  }
}

// 同意协议后（或已 allow）才执行的启动逻辑；由同意回调与 bootstrap 调用。
// ensureForTab 内部各链路完成时会自行 render，这里先按已恢复的筛选/排序画一帧空态。
async function continueBootstrap() {
  if (agreedStarted) return;
  agreedStarted = true;
  log("======== 打开页面 ========");
  track("feature_used", { feature: "app_open" });
  render();
  showPendingReleaseNotes();
  await ensureForTab(activeTab);
}

// 手动刷新：只刷当前页签需要的数据，并绕过缓存强制取新
async function refreshCurrentTab() {
  log("手动刷新 · 页签:", activeTab);
  track("feature_used", { feature: "refresh" });
  if (activeTab === "advanced") {
    setStatus("高级 · 调试日志");
    return;
  }
  await ensureForTab(activeTab, { force: true });
}

// 按当前 tab 渲染。opts.preserveScroll：静默刷新时尽量保住滚动位置，并关掉已失效的右键菜单
function render(opts = {}) {
  const scroller = $(".main-scroll");
  const keepTop = opts.preserveScroll && scroller ? scroller.scrollTop : null;
  if (keepTop != null) closeContextMenu();
  const listView = $("#listView");
  const advancedView = $("#advancedView");
  if (activeTab === "advanced") {
    syncLoadErrors();
    listView.style.display = "none";
    advancedView.style.display = "block";
    setStatus("高级 · 调试日志");
    logToDom = true;
    flushLogBuffer();
    stopHintTimer();
    updateDataHint();
    updateNavBadges();
    if (keepTop != null && scroller) scroller.scrollTop = keepTop;
    return;
  }
  listView.style.display = "block";
  advancedView.style.display = "none";
  logToDom = false;
  const onlyPending = $("#onlyPending").checked;
  const onlySubmittable = $("#onlySubmittable").checked;
  const sortSel = $("#sortSelect");
  if (sortSel) sortMode = sortSel.value;

  // 「已隐藏」视图下「仅看未完成/可提交」没有语义，隐藏对应筛选项避免误解
  const hideFilters = activeTab === "hidden";
  $$(".toolbar .filter").forEach(lbl => { lbl.style.display = hideFilters ? "none" : "flex"; });

  const isChapter = activeTab === "chapter";
  $("#chapterJobFilter").style.display = isChapter ? "flex" : "none";
  $("#submittableLabel").textContent = isChapter ? "仅看开放待办" : "仅看可提交";
  sortSel.closest("label").style.display = isChapter ? "none" : "";

  const restoreAllBtn = $("#restoreAllBtn");
  if (restoreAllBtn) {
    const hasHidden = hiddenStore.size() > 0;
    restoreAllBtn.style.display = (activeTab === "hidden" && hasHidden) ? "inline-flex" : "none";
  }

  const hiddenWorkCount = hiddenStore.size("work");
  const hiddenExamCount = hiddenStore.size("exam");
  const courseItems = KINDS.flatMap(k => PIPELINES[k].items);
  const courseNames = Object.assign({}, courseNameMap, taskNameMap, chapterNameMap);
  syncCourseSelect(activeTab === "hidden"
    ? hiddenStore.courses().concat(courseItems)
    : courseItems.filter(it => !hiddenStore.hasCourse(itemCourseKey(it))), courseNames);
  if (isChapter) {
    const onlyJobs = $("#onlyChapterJobs").checked;
    const items = PIPELINES.chapter.items.filter(it => !onlyJobs || it.typeLabel === "任务点");
    const visible = items.filter(it => !hiddenStore.has("chapter", it));
    const shown = renderList({
      kind: "chapter", kindLabel: onlyJobs ? "任务点章节测验" : "章节作业", items,
      onlyPending, onlySubmittable, courseNameMap: chapterNameMap,
      mode: SORT_DEFAULT, appendBody: (content, list) => appendChapterBody(content, list, chapterNameMap)
    });
    const s = summarizeItems(visible);
    const parts = [`章节测验 ${visible.length}`, `未完成 ${s.pending}`, `已关闭 ${s.expired}`];
    if (hiddenStore.size("chapter")) parts.push(`已隐藏 ${hiddenStore.size("chapter")}`);
    if (shown.length !== visible.length) parts.push(`显示 ${shown.length}`);
    setStatus(parts.join(" · "));
  } else if (activeTab === "exam") {
    if (PIPELINES.exam.loaded) rehydrateItems(PIPELINES.exam.items);
    const visible = PIPELINES.exam.items.filter(e => !hiddenStore.has("exam", e));
    const shown = renderExams(PIPELINES.exam.items, onlyPending, onlySubmittable, courseNameMap, examDesktopMaps, sortMode, { context: "exam" });
    const s = summarizeItems(visible);
    const parts = [`未完成 ${s.pending}`, `可提交 ${s.submittable}`, `已过期 ${s.expired}`];
    if (hiddenExamCount) parts.push(`已隐藏 ${hiddenExamCount}`);
    if (shown.length !== visible.length) parts.push(`显示 ${shown.length}`);
    setStatus(parts.join(" · "));
  } else if (activeTab === "task") {
    if (PIPELINES.task.loaded) rehydrateItems(PIPELINES.task.items);
    const visible = PIPELINES.task.items.filter(t => !hiddenStore.has("task", t));
    const shown = renderTasks(PIPELINES.task.items, onlyPending, onlySubmittable, taskNameMap, sortMode, { context: "task" });
    const s = summarizeItems(visible);
    const parts = taskSummaryParts(s);
    if (hiddenStore.size("task")) parts.push(`已隐藏 ${hiddenStore.size("task")}`);
    if (shown.length !== visible.length) parts.push(`显示 ${shown.length}`);
    setStatus(parts.join(" · "));
  } else if (activeTab === "hidden") {
    if (PIPELINES.work.loaded) rehydrateItems(PIPELINES.work.items);
    if (PIPELINES.exam.loaded) rehydrateItems(PIPELINES.exam.items);
    if (PIPELINES.task.loaded) rehydrateItems(PIPELINES.task.items);
    const shown = renderHidden(courseNames, examDesktopMaps, sortMode);
    const counts = KINDS.map(k => PIPELINES[k].label + " " + hiddenStore.size(k));
    counts.unshift("课程 " + hiddenStore.courses().length);
    if (shown !== hiddenStore.size()) counts.push(`显示 ${shown}`);
    setStatus("已隐藏 · " + counts.join(" · "));
  } else {
    if (PIPELINES.work.loaded) rehydrateItems(PIPELINES.work.items);
    const visible = PIPELINES.work.items.filter(w => !hiddenStore.has("work", w));
    const shown = renderWorks(PIPELINES.work.items, onlyPending, onlySubmittable, courseNameMap, sortMode, { context: "work" });
    const s = summarizeItems(visible);
    const parts = [`未完成 ${s.pending}`, `可提交 ${s.submittable}`, `已过期 ${s.expired}`];
    if (hiddenWorkCount) parts.push(`已隐藏 ${hiddenWorkCount}`);
    if (shown.length !== visible.length) parts.push(`显示 ${shown.length}`);
    setStatus(parts.join(" · "));
  }

  updateNavBadges();

  // 数据尚未就绪时，状态栏给出与遮罩一致的进度文案
  const loading = tabKinds(activeTab).map(k => PIPELINES[k]).filter(p => !p.loaded);
  if (loading.length) {
    setStatus(activeTab === "hidden" ? "正在检查" + loading.map(p => p.label).join("、") + "…" : loading[0].loadingText);
  }

  updateDataHint();
  syncLoadErrors();
  startHintTimer();
  if (keepTop != null && scroller) scroller.scrollTop = keepTop;
}

// 切换 tab：只加载该页签需要的数据（作业与考试各自独立链路）
function setTab(type) {
  if (type !== activeTab) hideLoginCard();
  activeTab = type;
  closeContextMenu();
  $$(".tab").forEach(b => {
    const selected = b.dataset.type === type;
    b.classList.toggle("active", selected);
    b.setAttribute("aria-pressed", String(selected));
  });
  log("切换页签:", type);
  writeUiPrefs();
  // 先把已有数据渲染出来（无数据时是空态，遮罩会盖住），再按需补数据
  render();
  ensureForTab(type);
}

function setStatus(text) { $("#status").textContent = text; }
function syncLoadErrors() {
  const failed = tabKinds(activeTab).map(k => PIPELINES[k]).filter(p => p.failure);
  const box = $("#error");
  if ($("#loginCard").style.display === "flex") {
    box.hidden = true;
    return;
  }
  const missing = failed.some(p => !p.loaded);
  // 首次加载失败时不显示「没有找到作业」等会让人误以为没有待办的空态。
  $("#content").hidden = missing && activeTab !== "hidden";
  box.hidden = !failed.length;
  box.textContent = failed.map(p =>
    p.label + (p.loaded ? "刷新失败，仍显示上次的数据。" : "加载失败。") + p.failure
  ).join("\n");
  if (failed.length) setStatus(missing ? "加载失败" : "刷新失败 · 数据可能已过期");
}

function restoreAllHidden() {
  let changed = hiddenStore.restoreAllCourses();
  for (const kind of KINDS) {
    for (const item of PIPELINES[kind].items) {
      if (hiddenStore.restore(kind, item)) changed = true;
    }
    if (PIPELINES[kind].loaded && hiddenStore.prune(kind, PIPELINES[kind].items)) changed = true;
  }
  if (changed) {
    log("全部恢复已隐藏条目");
    track("feature_used", { feature: "restore_all" });
    render();
  }
}

// ============ 事件绑定 ============

function persistAndRender() {
  writeUiPrefs();
  render();
}

$("#refreshBtn").addEventListener("click", refreshCurrentTab);
const restoreAllBtnEl = $("#restoreAllBtn");
if (restoreAllBtnEl) restoreAllBtnEl.addEventListener("click", restoreAllHidden);
$("#onlyChapterJobs").addEventListener("change", persistAndRender);
$("#onlyPending").addEventListener("change", persistAndRender);
$("#onlySubmittable").addEventListener("change", persistAndRender);
$("#sortSelect").addEventListener("change", persistAndRender);
$("#courseSelect").addEventListener("contextmenu", e => {
  const option = e.target.closest("option") || e.currentTarget.selectedOptions[0];
  if (!option?.value) return;
  const [courseId, clazzId] = option.value.split("_");
  showCourseMenu(e, { courseId, clazzId }, option.textContent);
});
$("#courseSelect").addEventListener("change", () => {
  preferredCourseKey = $("#courseSelect").value;
  persistAndRender();
});
let searchTimer = null;
$("#searchInput").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(persistAndRender, 120);
});
$("#searchInput").addEventListener("search", persistAndRender);
$("#searchInput").addEventListener("keydown", e => {
  if (e.key === "Escape") {
    e.preventDefault();
    $("#searchInput").value = "";
    persistAndRender();
  }
});
document.addEventListener("keydown", e => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
  e.preventDefault();
  const box = $("#searchInput");
  if (box) box.focus();
});
$$(".tab").forEach(btn => btn.addEventListener("click", () => setTab(btn.dataset.type)));
$("#clearLog").addEventListener("click", () => { logBuffer.length = 0; $("#logBody").innerHTML = ""; });

const loginForm = $("#loginForm");
const loginRefresh = $("#loginRefresh");
if (loginRefresh) {
  loginRefresh.addEventListener("click", async () => {
    if (checkingWebLogin) return;
    checkingWebLogin = true;
    setLoginError("");
    loginRefresh.textContent = "正在检查…";
    const controls = [loginRefresh, $("#loginSubmit"), $("#loginClear")];
    for (const button of controls) button.disabled = true;
    try {
      await refreshCurrentTab();
    } finally {
      checkingWebLogin = false;
      loginRefresh.textContent = "我已登录，刷新";
      for (const button of controls) button.disabled = false;
      if ($("#loginCard").style.display === "flex") loginRefresh.focus();
    }
  });
}
if (loginForm) {
  loginForm.addEventListener("submit", async e => {
    e.preventDefault();
    if (checkingWebLogin) return;
    const phone = ($("#loginPhone") && $("#loginPhone").value.trim()) || "";
    const password = ($("#loginPassword") && $("#loginPassword").value) || "";
    if (!phone || !password) {
      setLoginError("请输入手机号和密码");
      return;
    }
    const btn = $("#loginSubmit");
    const clearBtn = $("#loginClear");
    if (btn) btn.disabled = true;
    if (clearBtn) clearBtn.disabled = true;
    if (loginRefresh) loginRefresh.disabled = true;
    setLoginError("");
    try {
      await cxLogin({ phone, password });
      const passEl = $("#loginPassword");
      if (passEl) passEl.value = "";
      autoLoginTried = true;
      autoLoginOk = true;
      if ($("#loginRemember") && $("#loginRemember").checked) {
        if (!(await writeSavedLogin(phone, password))) {
          log("✗ 已登录，但本机加密保存失败");
          setStatus("已登录，本机保存失败，下次仍需手动登录");
        }
      } else if (!(await clearSavedLogin())) {
        setStatus("已登录，但本机凭据未完全清除，请重试");
      }
      hideLoginCard();
      track("feature_used", { feature: "login" });
      await refreshCurrentTab();
    } catch (err) {
      setLoginError(requestErrorMessage(err));
      if (!diagnosedCxErrors.has(err)) track("error", { error: "login_failed" });
    } finally {
      if (btn) btn.disabled = false;
      if (clearBtn) clearBtn.disabled = false;
      if (loginRefresh) loginRefresh.disabled = false;
    }
  });
}
const loginOpenPage = $("#loginOpenPage");
if (loginOpenPage) {
  loginOpenPage.addEventListener("click", () => openTab(CX_PASSPORT_PAGE));
}
const loginClear = $("#loginClear");
if (loginClear) {
  loginClear.addEventListener("click", async () => {
    loginClear.disabled = true;
    try {
      const ok = await clearSavedLogin();
      if (!ok) {
        setLoginError("未能完全清除本机凭据，请重试");
        return;
      }
      autoLoginTried = false;
      autoLoginOk = false;
      const phoneEl = $("#loginPhone");
      const passEl = $("#loginPassword");
      if (phoneEl) phoneEl.value = "";
      if (passEl) passEl.value = "";
      const remEl = $("#loginRemember");
      if (remEl) remEl.checked = false;
      setLoginError("已清除本机保存的账号");
    } finally {
      loginClear.disabled = false;
    }
  });
}

// ---------- 主题切换（浅色 / 深色 / 跟随系统） ----------

const THEME_KEY = "chaoxing.theme.v1";
const THEME_MODES = ["light", "dark", "system"];

function readTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (THEME_MODES.includes(v)) return v;
  } catch (e) {}
  return "system";
}

function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", mode);
  }
}

function cycleTheme() {
  const modes = THEME_MODES;
  const cur = readTheme();
  const next = modes[(modes.indexOf(cur) + 1) % modes.length];
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  applyTheme(next);
  updateThemeBtn(next);
  log("切换主题:", next);
}

function updateThemeBtn(mode) {
  const btn = $("#themeToggle");
  if (!btn) return;
  // 图标与文案拆成两个 span：手机端 CSS 只显示图标（左下角圆形钮），桌面端完整显示
  const map = { light: ["☀", "浅色"], dark: ["☾", "深色"], system: ["◐", "跟随系统"] };
  const [icon, label] = map[mode] || map.system;
  btn.innerHTML = '<span class="theme-icon">' + icon + '</span><span class="theme-label">' + label + '</span>';
  btn.title = "当前主题：" + label + "（点击切换）";
  btn.setAttribute("aria-label", btn.title);
}

function setupThemeToggle() {
  const btn = $("#themeToggle");
  if (!btn) return;
  applyTheme(readTheme());
  updateThemeBtn(readTheme());
  btn.addEventListener("click", cycleTheme);
  // 跟随系统时实时响应系统变化
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (readTheme() === "system") applyTheme("system");
  });
}

document.addEventListener("DOMContentLoaded", () => {
  $$(".tab").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.type === activeTab)));
  renderVersion();
  setupAdvancedUnlock();
  setupThemeToggle();
  setupReleaseNotes();
  applyUiPrefs();
  bootstrap();
});
