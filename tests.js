"use strict";

// app.util.js 纯函数的零依赖单元测试（Node 内置 test runner，npm test）。
// 这些函数是截止时间推算/展示与查询串解析的正确性核心，站点文案怪癖
// （「剩余218小时9分钟」「已截止」等）回归时先在这里补用例。

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {
  parseQuery, parseRemainMs, formatRemain, formatAgo, versionParts, compareVersions, releasesBetween,
  isTaskExpired, taskTypeLabel, taskCompletionKind, taskCompletionLabel, quizCompletion,
  parseDiscussionUserPuid, isOwnDiscussionReply
} = require("./app.util.js");

const appSource = fs.readFileSync(require.resolve("./app.js"), "utf8");
const backgroundSource = fs.readFileSync(require.resolve("./background.js"), "utf8");

function functionSource(source, name) {
  const functionStart = source.indexOf(`function ${name}(`);
  assert.notEqual(functionStart, -1, `源码中应存在 ${name}()`);
  const start = source.slice(functionStart - 6, functionStart) === "async " ? functionStart - 6 : functionStart;
  const bodyStart = source.indexOf(") {", functionStart) + 1;
  let depth = 0;
  for (let i = bodyStart; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`无法提取 ${name}()`);
}

function appFunctionSource(name) {
  return functionSource(appSource, name);
}

function loadAppFunctions(names, globals = {}, prelude = "") {
  const context = vm.createContext({ console, URL, URLSearchParams, ...globals });
  const exports = names.join(", ");
  vm.runInContext(`${prelude}\n${names.map(appFunctionSource).join("\n")}\nglobalThis.appFunctions = { ${exports} };`, context);
  return context.appFunctions;
}

function loadBackgroundFunctions(names, globals = {}, prelude = "") {
  const context = vm.createContext({ console, ...globals });
  const exports = names.join(", ");
  const source = names.map(name => functionSource(backgroundSource, name)).join("\n");
  vm.runInContext(`${prelude}\n${source}\nglobalThis.backgroundFunctions = { ${exports} };`, context);
  return context.backgroundFunctions;
}

test("parseQuery 基本解析与编码值", () => {
  assert.deepEqual(parseQuery("a=1&b=2"), { a: "1", b: "2" });
  assert.deepEqual(parseQuery("taskrefId=123&courseId=45"), { taskrefId: "123", courseId: "45" });
  assert.deepEqual(parseQuery("q=%E4%BD%9C%E4%B8%9A&x"), { q: "作业", x: "" });
  assert.deepEqual(parseQuery(""), {});
  assert.deepEqual(parseQuery("a=1&a=2"), { a: "2" });
});

test("parseRemainMs 组合单位与截止文案", () => {
  // 页面实测文案：「剩余218小时9分钟」
  assert.equal(parseRemainMs("剩余218小时9分钟"), 218 * 3600000 + 9 * 60000);
  assert.equal(parseRemainMs("剩余3天2小时"), 3 * 86400000 + 2 * 3600000);
  assert.equal(parseRemainMs("剩余30秒"), 30 * 1000);
  assert.equal(parseRemainMs("剩余1.5小时"), 1.5 * 3600000);
  // 已截止类文案返回 0
  assert.equal(parseRemainMs("已截止"), 0);
  assert.equal(parseRemainMs("已结束"), 0);
  assert.equal(parseRemainMs("已过期"), 0);
  // 空与无法识别返回 null
  assert.equal(parseRemainMs(""), null);
  assert.equal(parseRemainMs(null), null);
  assert.equal(parseRemainMs("剩余"), null);
});

test("formatRemain 紧凑文案", () => {
  assert.equal(formatRemain(null), "");
  assert.equal(formatRemain(0), "已截止");
  assert.equal(formatRemain(-1000), "已截止");
  // formatRemain：超过 1 天时只展示 天+小时，不含分钟（既有行为）
  assert.equal(formatRemain(218 * 3600000 + 9 * 60000), "剩9天2小时");
  assert.equal(formatRemain(5 * 3600000 + 9 * 60000), "剩5小时9分");
  assert.equal(formatRemain(3 * 86400000 + 2 * 3600000), "剩3天2小时");
  assert.equal(formatRemain(5 * 60000), "剩5分");
  assert.equal(formatRemain(30 * 1000), "不足1分钟");
});

test("isTaskExpired 灰图过期、蓝图/无后缀有效，缺 logo 按 status 判", () => {
  assert.equal(isTaskExpired("https://x/active_type_2_gray.png?v=7", 1), true);
  assert.equal(isTaskExpired("https://x/active_type_2_blue.png?v=7", 2), false);
  assert.equal(isTaskExpired("https://x/active_type_42_gray.png?v=1", 1), true);
  assert.equal(isTaskExpired("https://x/active_type_35.png?v=7", 1), false);
  assert.equal(isTaskExpired("https://x/active_type_2.png?v=7", 2), false);
  assert.equal(isTaskExpired("", 2), true);
  assert.equal(isTaskExpired("", 1), false);
  assert.equal(isTaskExpired(null, 0), false);
});

test("taskTypeLabel 各类型名称与 35 分组/个人区分", () => {
  assert.equal(taskTypeLabel(2), "签到");
  assert.equal(taskTypeLabel("74"), "签退");
  assert.equal(taskTypeLabel(4), "抢答");
  assert.equal(taskTypeLabel(5), "主题讨论");
  assert.equal(taskTypeLabel(50), "主题讨论");
  assert.equal(taskTypeLabel(11), "选人");
  assert.equal(taskTypeLabel(14), "问卷");
  assert.equal(taskTypeLabel(23), "评分");
  assert.equal(taskTypeLabel(42), "随堂练习");
  assert.equal(taskTypeLabel(43), "投票");
  assert.equal(taskTypeLabel(68), "互动练习");
  assert.equal(taskTypeLabel(82), "分组讨论");
  assert.equal(taskTypeLabel(35, { isnorm: 1, isSpecialPersonalTask: 0 }), "分组任务");
  assert.equal(taskTypeLabel(35, { isnorm: 1, isSpecialPersonalTask: 1 }), "个人任务");
  assert.equal(taskTypeLabel(35, { isnorm: 0 }), "个人任务");
  assert.equal(taskTypeLabel(35), "个人任务");
  assert.equal(taskTypeLabel(99), "活动");
  assert.equal(taskTypeLabel(undefined), "活动");
});

test("任务完成状态类型与徽标文案", () => {
  assert.equal(taskCompletionKind(42), "submit");
  assert.equal(taskCompletionKind("14"), "submit");
  assert.equal(taskCompletionKind(5), "reply");
  assert.equal(taskCompletionKind(50), "reply");
  assert.equal(taskCompletionKind(2), "");
  assert.equal(taskCompletionLabel(42, "done"), "已提交");
  assert.equal(taskCompletionLabel(14, "pending"), "未提交");
  assert.equal(taskCompletionLabel(5, "done"), "已回复");
  assert.equal(taskCompletionLabel(50, "pending"), "未回复");
  assert.equal(taskCompletionLabel(42, "unknown"), "状态未知");
  assert.equal(taskCompletionLabel(2, "done"), "");
});

test("quizCompletion 仅 status=3 为已提交，畸形响应为未知", () => {
  assert.equal(quizCompletion({ result: 1, data: { pptUserAttend: { status: 3 } } }), "done");
  assert.equal(quizCompletion({ result: 1, data: { pptUserAttend: { status: "3" } } }), "done");
  assert.equal(quizCompletion({ result: 1, data: { pptUserAttend: { status: 1 } } }), "pending");
  assert.equal(quizCompletion({ result: 1, data: { pptUserAttend: null } }), "pending");
  assert.equal(quizCompletion({ result: 0, data: null }), "unknown");
  assert.equal(quizCompletion(null), "unknown");
});

test("讨论页只解析当前用户 puid，畸形输入返回空", () => {
  const html = `window.obj = {\n\tuser:{"name":"不保存","puid":420126524},\n\ttopic:{"id":1}\n};`;
  assert.equal(parseDiscussionUserPuid(html), "420126524");
  assert.equal(parseDiscussionUserPuid("user:{bad json},\ntopic:{}"), "");
  assert.equal(parseDiscussionUserPuid("user:{\"puid\":null},\ntopic:{}"), "");
  assert.equal(parseDiscussionUserPuid(""), "");
});

test("讨论回复识别本人一级和二级回复，不认领他人回复", () => {
  assert.equal(isOwnDiscussionReply({ createrPuid: 420126524 }, "420126524"), true);
  assert.equal(isOwnDiscussionReply({ create_puid: 420126524 }, 420126524), true);
  assert.equal(isOwnDiscussionReply({ createrPuid: 1, second_data: [{ createrPuid: 420126524 }] }, "420126524"), true);
  assert.equal(isOwnDiscussionReply({ createrPuid: 1 }, "420126524"), false);
  assert.equal(isOwnDiscussionReply({ createrPuid: 420126524 }, ""), false);
  assert.equal(isOwnDiscussionReply(null, "420126524"), false);
});

test("任务解析初始化完成状态，活动结束不冒充学生已完成", () => {
  const { parseActiveTasks } = loadAppFunctions(
    ["parseActiveTasks"],
    { taskTypeLabel, isTaskExpired, taskCompletionKind },
    `const TASK_TYPES = new Set([2, 5, 14, 42]);
     function taskDetailUrl() { return "https://mobilelearn.chaoxing.com/detail"; }
     function courseActiveListUrl() { return "https://mobilelearn.chaoxing.com/list"; }`
  );
  const activeList = [42, 14, 5, 2].map((activeType, index) => ({
    id: index + 1, activeType, nameOne: String(activeType), logo: "active_type_gray.png", status: 2
  }));
  const items = parseActiveTasks({ data: { activeList } }, "1", "2");
  assert.deepEqual(Array.from(items, item => item.completion), ["unknown", "unknown", "unknown", null]);
  assert.ok(items.every(item => item.status === "已结束"));
});

test("未完成筛选优先使用学生完成状态", () => {
  const { isPendingItem } = loadAppFunctions(["statusClass", "isPendingItem"]);
  assert.equal(isPendingItem({ status: "进行中", completion: "done" }), false);
  assert.equal(isPendingItem({ status: "已结束", completion: "pending" }), true);
  assert.equal(isPendingItem({ status: "已结束", completion: "unknown" }), true);
  assert.equal(isPendingItem({ status: "进行中", completion: null }), true);
  assert.equal(isPendingItem({ status: "已结束", completion: null }), false);
});

test("讨论状态读取跨页并检查置顶回复", async () => {
  const calls = [];
  const globals = {
    isOwnDiscussionReply,
    fetchDiscussionInfo: async () => ({ uuid: "u", bbsid: "b" }),
    fetchDiscussionReplyPage: async (info, opts) => {
      calls.push(opts);
      if (opts.top) return { datas: [{ createrPuid: 999 }] };
      if (opts.lastValue == null) {
        return { datas: [{ createrPuid: 1 }], poff: { lastPage: 0, lastValue: 20, lastAuxValue: "a" } };
      }
      return { datas: [{ createrPuid: 2 }], poff: { lastPage: 1 } };
    }
  };
  const { fetchDiscussionTaskCompletion } = loadAppFunctions(
    ["fetchDiscussionTaskCompletion"], globals, "const TASK_DISCUSS_MAX_PAGES = 50;"
  );
  const getPuid = async () => "420126524";
  assert.equal(await fetchDiscussionTaskCompletion({ taskId: "a" }, getPuid), "pending");
  assert.equal(calls.length, 3);
  assert.equal(calls[1].lastValue, 20);
  assert.equal(calls[1].lastAuxValue, "a");
  assert.equal(calls[2].top, true);

  calls.length = 0;
  globals.fetchDiscussionReplyPage = async (info, opts) => {
    calls.push(opts);
    if (opts.top) return { datas: [] };
    if (opts.lastValue == null) {
      return { datas: [{ createrPuid: 1 }], poff: { lastPage: 0, lastValue: 20 } };
    }
    return { datas: [{ createrPuid: 2, second_data: [{ createrPuid: 420126524 }] }], poff: { lastPage: 1 } };
  };
  const { fetchDiscussionTaskCompletion: fetchNestedCompletion } = loadAppFunctions(
    ["fetchDiscussionTaskCompletion"], globals, "const TASK_DISCUSS_MAX_PAGES = 50;"
  );
  assert.equal(await fetchNestedCompletion({ taskId: "b" }, getPuid), "done");
  assert.equal(calls.some(opts => opts.top), false);
});

test("formatAgo 相对时间文案", () => {
  assert.equal(formatAgo(-1), "");
  assert.equal(formatAgo(Infinity), "");
  assert.equal(formatAgo(30 * 1000), "30 秒前");
  assert.equal(formatAgo(90 * 1000), "1 分钟前");
  assert.equal(formatAgo(59 * 60 * 1000), "59 分钟前");
  assert.equal(formatAgo(90 * 60 * 1000), "1 小时前");
});

test("版本比较按数字段处理并拒绝非法格式", () => {
  assert.deepEqual(versionParts("1.2.3"), [1, 2, 3]);
  assert.equal(versionParts("1.02.3"), null);
  assert.equal(versionParts("1.2.65536"), null);
  assert.equal(compareVersions("1.2.10", "1.2.9"), 1);
  assert.equal(compareVersions("1.2", "1.2.0.0"), 0);
  assert.equal(compareVersions("1.1.18", "1.2.1"), -1);
});

test("1.2.1 升到 1.2.5 恰好选择四个版本且最新在前", () => {
  const releases = [
    { version: "1.2.5", changes: ["五"] },
    { version: "1.2.4", changes: ["四"] },
    { version: "1.2.3", changes: ["三"] },
    { version: "1.2.2", changes: ["二"] },
    { version: "1.2.1", changes: ["一"] },
    { version: "1.2.6", changes: ["尚未安装"] }
  ];
  const selected = releasesBetween(releases, "1.2.1", "1.2.5");
  assert.equal(selected.length, 4);
  assert.deepEqual(Array.from(selected, item => item.version), ["1.2.5", "1.2.4", "1.2.3", "1.2.2"]);
  assert.deepEqual(releasesBetween(releases, "1.2.5", "1.2.5"), []);
});

test("更新日志过滤远端畸形、重复和空白条目", () => {
  const selected = releasesBetween([
    { version: "1.2.2", changes: ["  有效内容  ", "", null] },
    { version: "1.2.2", changes: ["重复版本"] },
    { version: "1.2.3", changes: ["", "  "] },
    { version: "1.02.4", changes: ["非法版本"] },
    null
  ], "1.2.1", "1.2.5");
  assert.equal(selected.length, 1);
  assert.equal(selected[0].changes[0], "有效内容");
});

test("后台连续升级保留最早未查看版本，安装不弹日志", async () => {
  const key = "chaoxing.releaseNotes.pending.v1";
  let currentVersion = "1.2.2";
  const store = {};
  const chrome = {
    runtime: { getManifest: () => ({ version: currentVersion }) },
    storage: { local: {
      get: async name => ({ [name]: store[name] }),
      set: async values => { Object.assign(store, values); },
      remove: async name => { delete store[name]; }
    } }
  };
  const { recordInstalledVersion } = loadBackgroundFunctions(
    ["isChromeVersion", "recordInstalledVersion"],
    { chrome },
    `const RELEASE_NOTES_PENDING_KEY = ${JSON.stringify(key)};`
  );

  await recordInstalledVersion({ reason: "update", previousVersion: "1.2.1" });
  assert.equal(store[key].fromVersion, "1.2.1");
  assert.equal(store[key].toVersion, "1.2.2");

  currentVersion = "1.2.5";
  await recordInstalledVersion({ reason: "update", previousVersion: "1.2.2" });
  assert.equal(store[key].fromVersion, "1.2.1");
  assert.equal(store[key].toVersion, "1.2.5");

  await recordInstalledVersion({ reason: "install" });
  assert.equal(Object.hasOwn(store, key), false);
});

test("parseWorks 支持只有 workRelationId 的列表项", () => {
  const nodes = {
    'p[aria-hidden="true"]': { textContent: "  作业标题  " },
    ".status": { textContent: "  未交  " },
    ".fr": null,
    img: null
  };
  const li = {
    getAttribute: name => name === "data" ? "/work/doHomeWorkNew?workRelationId=123&courseId=45&clazzId=67" : null,
    querySelector: selector => nodes[selector] || null,
    querySelectorAll: selector => selector === "span" ? [] : []
  };
  class DOMParserStub {
    parseFromString() {
      return { querySelectorAll: selector => selector === "li" ? [li] : [] };
    }
  }
  const { parseWorks } = loadAppFunctions(["parseListItems", "parseWorks"], {
    DOMParser: DOMParserStub,
    parseQuery,
    parseRemainMs,
    $: (selector, root) => root.querySelector(selector),
    $$: (selector, root) => [...root.querySelectorAll(selector)]
  });

  const items = parseWorks("<li></li>");
  assert.equal(items.length, 1);
  assert.equal(items[0].workId, "123");
  assert.equal(items[0].title, "作业标题");
  assert.equal(items[0].courseId, "45");
  assert.equal(items[0].clazzId, "67");
});

test("fingerprintItems 覆盖截止时间与打开方式相关字段", () => {
  const { fingerprintItems } = loadAppFunctions(["fingerprintItems"]);
  const base = {
    courseId: "45", clazzId: "67", workId: "123", status: "未交",
    expired: false, title: "作业", deadline: 1000, rawUrl: "https://example.test/a",
    typeLabel: "作业", openKind: "desktop", completion: "pending"
  };
  const options = { extraOf: item => `${item.typeLabel}|${item.openKind}` };
  const original = fingerprintItems([base], "workId", options);
  for (const patch of [
    { deadline: 2000 },
    { rawUrl: "https://example.test/b" },
    { typeLabel: "考试" },
    { openKind: "mobile" },
    { completion: "done" }
  ]) {
    assert.notEqual(fingerprintItems([{ ...base, ...patch }], "workId", options), original, JSON.stringify(patch));
  }
});

test("track 仅在明确允许时发送，且不包含 detail", () => {
  let consent = null;
  const requests = [];
  const { track } = loadAppFunctions(
    ["readTelemetryConsent", "getManifestVersion", "track"],
    {
      localStorage: { getItem: () => consent },
      chrome: { runtime: { getManifest: () => ({ version: "1.2.3" }) } },
      fetch: (url, options) => {
        requests.push({ url, options });
        return Promise.resolve();
      }
    },
    'const TELEMETRY_URL = "https://telemetry.invalid/event";\n' +
    'const TELEMETRY_CONSENT_KEY = "chaoxing.telemetry.consent.v1";\n' +
    "let cachedManifestVersion = null;"
  );

  for (const value of [null, "deny"]) {
    consent = value;
    track("error", { error: "network", detail: "敏感详情" });
    assert.equal(requests.length, 0, `consent=${value} 不应发送`);
  }

  consent = "allow";
  track("error", { error: "network", detail: "敏感详情" });
  assert.equal(requests.length, 1);
  const body = JSON.parse(requests[0].options.body);
  assert.deepEqual(body, { event: "error", version: "1.2.3", error: "network" });
  assert.equal(Object.hasOwn(body, "detail"), false);
});

test("rehydrateItems 更新过期状态且保留未来有效项状态", () => {
  const { rehydrateItems } = loadAppFunctions(["rehydrateItems"]);
  const now = Date.now();
  const past = { deadline: now - 60_000, expired: false, status: "进行中" };
  const future = { deadline: now + 60_000, expired: false, status: "进行中" };
  rehydrateItems([past, future]);

  assert.equal(past.expired, true);
  assert.match(past.status, /截止|过期|结束/);
  assert.ok(past.remainMs <= 0);
  assert.equal(future.expired, false);
  assert.equal(future.status, "进行中");
  assert.ok(future.remainMs > 0);
});

test("buildAllExamDesktopMaps 复用签名覆盖考试状态与入口字段", async () => {
  const calls = [];
  const buildExamDesktopMap = async (courseId, clazzId, exams) => {
    calls.push(exams.map(exam => ({ ...exam })));
    return Object.fromEntries(exams.map(exam => [`desktop-${exam.examId}-${exam.status}`, `https://example.test/${exam.examId}`]));
  };
  const { buildAllExamDesktopMaps } = loadAppFunctions(
    ["groupByCourse", "buildAllExamDesktopMaps"],
    { buildExamDesktopMap, log: () => {} }
  );
  const base = {
    courseId: "c", clazzId: "k", examId: "1", status: "未交",
    expired: false, rawUrl: "https://example.test/start"
  };
  const key = "c_k";
  const prevMaps = { [key]: { 1: "https://example.test/old" } };

  const unchanged = await buildAllExamDesktopMaps([{ ...base }], prevMaps, { reuse: true, prevItems: [{ ...base }] });
  assert.equal(unchanged[key], prevMaps[key]);
  assert.equal(calls.length, 0);

  for (const patch of [
    { examId: "2" },
    { status: "已交" },
    { rawUrl: "https://example.test/changed" }
  ]) {
    const before = calls.length;
    const maps = await buildAllExamDesktopMaps([{ ...base, ...patch }], prevMaps, { reuse: true, prevItems: [{ ...base }] });
    assert.equal(calls.length, before + 1, `字段变化应重新探测: ${JSON.stringify(patch)}`);
    assert.notEqual(maps[key], prevMaps[key]);
  }

  const expired = await buildAllExamDesktopMaps([{ ...base, expired: true }], prevMaps, { reuse: true, prevItems: [{ ...base }] });
  assert.deepEqual(Object.keys(expired[key]), []);
});
