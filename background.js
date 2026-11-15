// 升级事件在扩展页未打开时也会触发，因此由后台记录完整的待展示版本区间。
const RELEASE_NOTES_PENDING_KEY = "chaoxing.releaseNotes.pending.v1";

function isChromeVersion(version) {
  return typeof version === "string" &&
    /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,3}$/.test(version) &&
    version.split(".").every(part => Number(part) <= 65535);
}

async function recordInstalledVersion(details) {
  if (!details || (details.reason !== "update" && details.reason !== "install")) return;
  try {
    if (details.reason === "install") {
      await chrome.storage.local.remove(RELEASE_NOTES_PENDING_KEY);
      return;
    }
    const previousVersion = details.previousVersion;
    const toVersion = chrome.runtime.getManifest().version;
    if (!isChromeVersion(previousVersion) || !isChromeVersion(toVersion) || previousVersion === toVersion) return;
    const stored = await chrome.storage.local.get(RELEASE_NOTES_PENDING_KEY);
    const pending = stored && stored[RELEASE_NOTES_PENDING_KEY];
    // 连续跨版且用户尚未查看时保留最早的起点，不能只剩最后一次升级区间。
    const fromVersion = pending && isChromeVersion(pending.fromVersion) && isChromeVersion(pending.toVersion)
      ? pending.fromVersion
      : previousVersion;
    await chrome.storage.local.set({
      [RELEASE_NOTES_PENDING_KEY]: { fromVersion, toVersion }
    });
  } catch (e) {
    console.error("记录扩展升级版本失败:", e);
  }
}

chrome.runtime.onInstalled.addListener(recordInstalledVersion);

// 点击工具栏图标：直接创建扩展页，合并在途点击以避免快速连点重复创建
let appTabCreation = null;
chrome.action.onClicked.addListener(() => {
  if (appTabCreation) return;
  const url = chrome.runtime.getURL("app.html");
  appTabCreation = chrome.tabs.create({ url })
    .catch((e) => console.error("创建扩展页失败:", e))
    .finally(() => { appTabCreation = null; });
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
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: "timeout" }), timeoutMs);
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") finish({ ok: true });
    };
    const onRemoved = (id) => {
      if (id === tabId) finish({ ok: false, error: "removed" });
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab && tab.status === "complete") finish({ ok: true });
    }).catch((e) => finish({ ok: false, error: String(e && e.message || e) }));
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
      if (tabId == null) throw new Error("tab creation failed");
      sendResponse(await waitForTab(tabId, WARM_TIMEOUT_MS));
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
