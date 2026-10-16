// 点击工具栏图标：已有扩展页则切过去，避免反复新开标签
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("app.html");
  try {
    const tabs = await chrome.tabs.query({ url });
    const tab = tabs && tabs[0];
    if (tab && tab.id) {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
  } catch (e) {
    console.warn("复用已开标签失败，改为新建:", e);
  }
  await chrome.tabs.create({ url });
});

// 扩展页是 chrome-extension:// 源，对 *.chaoxing.com 的 fetch 是跨站子请求。
// 超星 302 上的 Set-Cookie 没有 SameSite=None（默认 Lax），会被浏览器丢掉，
// 导致 passport 已登录但 mooc 站点会话没种上。顶级导航可以接受这些 cookie。
const WARM_TIMEOUT_MS = 8000;

function isChaoxingHttps(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return host === "chaoxing.com" || host.endsWith(".chaoxing.com");
  } catch (e) {
    return false;
  }
}

function waitForTab(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") finish();
    };
    const onRemoved = (id) => {
      if (id === tabId) finish();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab && tab.status === "complete") finish();
    }).catch(() => finish());
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "warmChaoxing") return;
  const url = msg.url;
  if (!isChaoxingHttps(url)) {
    sendResponse({ ok: false, error: "refused" });
    return;
  }
  (async () => {
    let tabId = null;
    try {
      const tab = await chrome.tabs.create({ url, active: false });
      tabId = tab && tab.id;
      if (tabId) await waitForTab(tabId, WARM_TIMEOUT_MS);
      sendResponse({ ok: true });
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message || e) });
    } finally {
      if (tabId != null) {
        try { await chrome.tabs.remove(tabId); } catch (e) {}
      }
    }
  })();
  return true;
});
