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

function courseCatalogGlobals() {
  const fields = {
    ".courseId": { value: "course-1" },
    ".clazzId": { value: "class-1" },
    ".curPersonId": { value: "student-1" },
    ".course-name": { textContent: "  模拟课程  " }
  };
  const card = { querySelector: selector => fields[selector] || null };
  class DOMParserStub {
    parseFromString() {
      return { querySelectorAll: selector => selector === ".course" ? [card] : [] };
    }
  }
  return {
    DOMParser: DOMParserStub,
    $: (selector, root) => root.querySelector(selector),
    $$: (selector, root) => [...root.querySelectorAll(selector)],
    log: () => {}
  };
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

test("renderList 实际筛选路径统一使用个人完成状态", () => {
  const content = { innerHTML: "", appendChild: () => {} };
  const { renderList } = loadAppFunctions(
    ["statusClass", "isPendingItem", "isSubmittableItem", "isActionableItem", "renderList"],
    {
      $: () => content,
      hiddenStore: { has: () => false, size: () => 0 },
      applyQueryAndCourse: list => list,
      hasQueryOrCourse: () => false,
      emptyFilterNodes: () => [],
      el: () => ({}),
      log: () => {}
    }
  );
  const filter = (kind, items) => renderList({
    kind, kindLabel: kind, items, onlyPending: true, onlySubmittable: false,
    courseNameMap: {}, mode: "default", appendBody: () => {}
  });
  const tasks = [
    { id: "进行中已完成", status: "进行中", completion: "done" },
    { id: "进行中未完成", status: "进行中", completion: "pending" },
    { id: "已结束未完成", status: "已结束", completion: "pending" },
    { id: "已结束无个人状态", status: "已结束", completion: null },
    { id: "已结束状态未知", status: "已结束", completion: "unknown" }
  ];
  assert.deepEqual(
    Array.from(filter("task", tasks), item => item.id),
    ["进行中未完成", "已结束未完成", "已结束状态未知"]
  );
  for (const kind of ["work", "exam"]) {
    const items = [{ id: "未完成", status: "未交" }, { id: "已完成", status: "已交" }];
    assert.deepEqual(Array.from(filter(kind, items), item => item.id), ["未完成"], kind);
  }
});

function loadHiddenStore(storage) {
  const source = appSource.slice(appSource.indexOf("const HIDDEN_KEY ="), appSource.indexOf('window.addEventListener("storage"'));
  const context = vm.createContext({
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    log() {}, track() {},
    PIPELINES: Object.fromEntries(["work", "chapter", "exam", "task"].map(kind => [kind, { label: kind }]))
  });
  const helpers = ["readJsonStorage", "writeJsonStorage", "itemCourseKey"].map(appFunctionSource).join("\n");
  return vm.runInContext(helpers + "\n" + source + "\nhiddenStore", context);
}

test("整课隐藏跨页签、跨刷新生效，保留同课程其他班及单独隐藏的作业", () => {
  const storage = new Map([["chaoxing.hiddenItems.v2", JSON.stringify({ work: ["10_20_old"] })]]);
  const store = loadHiddenStore(storage);
  const course = { courseId: "10", clazzId: "20" };
  const old = { ...course, workId: "old" };
  assert.equal(store.hasItem("work", old), true);
  assert.equal(store.hideCourse({ courseId: "10" }, "缺少班级"), false);
  assert.equal(store.hideCourse({ ...course, cpi: "private", rawUrl: "private" }, "测试课"), true);
  assert.equal(store.hideCourse(course, "测试课"), false);
  assert.equal(store.size(), 2);
  assert.equal(store.size("work"), 1);
  const reloaded = loadHiddenStore(storage);
  assert.deepEqual({ ...reloaded.courses()[0] }, { ...course, course: "测试课" });
  for (const kind of ["work", "chapter", "exam", "task"]) {
    const future = { ...course, workId: "new" };
    assert.equal(reloaded.has(kind, future), true);
    assert.equal(reloaded.hasItem(kind, future), false);
    assert.equal(reloaded.has(kind, { ...future, clazzId: "21" }), false);
  }
  assert.equal(reloaded.restoreCourse("10_20"), true);
  assert.equal(store.reload(), true);
  assert.equal(store.has("work", old), true);
  assert.equal(store.has("work", { ...course, workId: "new" }), false);
  assert.equal(store.size(), 1);
});

test("仅隐藏课程时无需加载条目，整课恢复不删除单项记录", () => {
  const storage = new Map();
  const hiddenStore = loadHiddenStore(storage);
  const { tabKinds } = loadAppFunctions(["tabKinds"], { hiddenStore, KINDS: ["work", "chapter", "exam", "task"] });
  const item = { courseId: "1", clazzId: "2", workId: "7" };
  hiddenStore.hideCourse(item, "课程");
  hiddenStore.hideCourse({ ...item, clazzId: "3" }, "课程");
  assert.equal(tabKinds("hidden").length, 0);
  hiddenStore.hide("work", item);
  assert.deepEqual(Array.from(tabKinds("hidden")), ["work"]);
  assert.equal(hiddenStore.restoreAllCourses(), true);
  assert.equal(loadHiddenStore(storage).size(), 1);
  assert.equal(hiddenStore.hasItem("work", item), true);
});

test("任务状态栏区分未完成、可处理与活动结束", () => {
  const { summarizeItems, taskSummaryParts } = loadAppFunctions([
    "statusClass", "isPendingItem", "isSubmittableItem", "isActionableItem", "summarizeItems", "taskSummaryParts"
  ]);
  const summary = summarizeItems([
    { status: "进行中", completion: "done", expired: false },
    { status: "进行中", completion: "pending", expired: false },
    { status: "已结束", completion: "pending", expired: true }
  ]);
  assert.equal(summary.pending, 2);
  assert.equal(summary.submittable, 1);
  assert.equal(summary.expired, 1);
  assert.deepEqual(Array.from(taskSummaryParts(summary)), ["未完成 2", "可处理 1", "已结束 1"]);
});

test("任务课程目录认证失败后自动登录并重试原请求", async () => {
  let loads = 0, logins = 0, warms = 0;
  const { fetchCourseCatalog } = loadAppFunctions(
    ["isAuthFailure", "fetchWithLoginRetry", "fetchCourseCatalog"],
    {
      ...courseCatalogGlobals(),
      fetchWithFallback: async () => ++loads === 1
        ? { text: "passport2 用户登录", ok: false, status: 401 }
        : { text: "course-list 课程", ok: true, status: 200 },
      ensureLoggedIn: async () => { logins++; },
      warmChaoxing: async () => { warms++; }
    }
  );
  const catalog = await fetchCourseCatalog({ tolerateErrors: false });
  assert.equal(loads, 2);
  assert.equal(logins, 1);
  assert.equal(warms, 0);
  assert.equal(catalog.courses.length, 1);
  assert.equal(catalog.courses[0].courseId, "course-1");
  assert.equal(catalog.courses[0].cpi, "student-1");
  assert.equal(catalog.names["course-1_class-1"], "模拟课程");
});

const chapterCourse = { courseId: "10", clazzId: "20", cpi: "30" };
const chapterRow = {
  identif: 0, chapterId: 11, workId: 0, title: "第一讲测验", chapterName: "1.1、政策",
  statusStr: "已查看", status: 0, chapterStatus: "open", isNonJob: false
};

test("章节作业区分分组、零 ID 测验、非任务点及学生完成状态", () => {
  const { parseChapterWork: parse, isActionableItem, isPendingItem, itemHideKey, matchesQuery } = loadAppFunctions([
    "parseChapterWork", "isPendingItem", "isSubmittableItem", "isActionableItem", "itemHideKey", "itemKindId", "matchesQuery"
  ]);
  const item = patch => parse({ ...chapterRow, ...patch }, chapterCourse);
  assert.equal(parse({ identif: 1 }, chapterCourse), null);
  assert.equal(item().typeLabel, "任务点");
  assert.equal(item({ isNonJob: true }).typeLabel, "非任务点");
  assert.equal(matchesQuery(item(), "政策", {}), true);
  const key = row => itemHideKey(row, "chapter");
  for (const other of [{ workId: 2 }, { chapterId: 12 }, { title: "第二份" }]) {
    assert.notEqual(key(item()), key(item(other)));
  }
  assert.notEqual(key(item()), key({ ...item(), clazzId: "21" }));
  assert.equal(isActionableItem(item()), true);
  assert.equal(isActionableItem(item({ chapterStatus: "close" })), false);
  assert.equal(isPendingItem(item({ chapterStatus: "close" })), true);
  assert.equal(isPendingItem(item({ status: 4, statusStr: "已完成" })), false);
  assert.equal(isPendingItem(item({ status: 1, statusStr: "已提交", redoUnSubmit: true })), true);
});

test("章节分页按课程学生标识读取全部测验，支持登录重试、空课，拒绝残缺数据", async () => {
  let calls = 0, logins = 0, count = 17, incomplete = false;
  const { fetchChapterWorksForCourse: fetchCourse } = loadAppFunctions(
    ["cxUrl", "chapterIndexUrl", "fetchWithFallback", "isLoginRedirect", "fetchWithLoginRetry",
      "isAuthFailure", "parseChapterWork", "fetchChapterWorksForCourse"],
    {
      log() {},
      ensureLoggedIn: async () => { logins++; },
      cxFetch: async (url, options, consume) => {
        const params = new URL(url).searchParams;
        assert.equal(params.get("cpi"), "30");
        assert.equal(params.get("status"), "0");
        assert.equal(params.get("pEnc"), "");
        if (++calls === 1) return consume({ ok: false, status: 401, text: async () => "用户登录" });
        const page = Number(params.get("page"));
        const pageInfo = { totalPage: Math.ceil(count / 16), totalResult: count, currentPageNo: count ? page : 0 };
        const results = count ? [{ identif: 1 }] : [];
        for (let n = (page - 1) * 16; n < Math.min(page * 16, count); n++) {
          if (!incomplete || page === 1) results.push({ ...chapterRow, workId: n });
        }
        return consume({ ok: true, status: 200, text: async () => JSON.stringify({ status: true, data: { pageInfo, results } }) });
      }
    },
    'const CHAPTER_BASE = "https://stat2-ans.chaoxing.com/stat2/chapter-exam/s/";'
  );
  assert.equal((await fetchCourse(chapterCourse)).length, 17);
  assert.equal(calls, 3);
  assert.equal(logins, 1);
  incomplete = true;
  await assert.rejects(fetchCourse(chapterCourse), /数量/);
  count = 0;
  assert.equal((await fetchCourse(chapterCourse)).length, 0);
  await assert.rejects(fetchCourse({}), /学生标识/);
});

test("章节跳转保留网页参数，已关闭或缺少跳转信息时打开本课统计页", async () => {
  let opened, reads = 0;
  const { chapterTransferUrl, openChapterWork } = loadAppFunctions(
    ["cxUrl", "chapterIndexUrl", "chapterTransferUrl", "openChapterWork"],
    {
      openTab: url => { opened = new URL(url); },
      cxFetch: async () => { reads++; return { ok: false }; }
    },
    'const CHAPTER_BASE = "https://stat2-ans.chaoxing.com/stat2/chapter-exam/s/";'
  );
  const item = { ...chapterCourse, chapterId: "11" };
  const transfer = new URL(chapterTransferUrl(item, "a+&", "b="));
  assert.equal(transfer.pathname, "/mycourse/transfer");
  const refer = new URL(transfer.searchParams.get("refer"));
  assert.equal(refer.pathname, "/mycourse/studentstudy");
  assert.equal(refer.searchParams.get("chapterId"), "11");
  assert.equal(refer.searchParams.get("enc"), "a+&");
  assert.equal(refer.searchParams.get("openc"), "b=");
  await openChapterWork({ ...item, expired: true });
  assert.equal(reads, 0);
  assert.equal(opened.pathname, "/stat2/chapter-exam/s/index");
  await openChapterWork(item);
  assert.equal(reads, 1);
  assert.equal(opened.searchParams.get("cpi"), "30");
});

test("按需加载章节和已隐藏类型，整批失败时不返回残缺章节列表", async () => {
  const hidden = new Set(["exam"]);
  const { tabKinds, buildAllChapterWorks } = loadAppFunctions(
    ["tabKinds", "buildAllChapterWorks", "mapTaskStatuses", "isNeedLogin", "isFetchNetworkError"],
    {
      KINDS: ["work", "chapter", "exam", "task"],
      hiddenStore: { size: kind => Number(hidden.has(kind)) },
      log() {},
      fetchChapterWorksForCourse: async c => {
        if (!c.cpi) throw new Error("缺少学生标识");
        return [c.courseId];
      }
    }
  );
  assert.deepEqual(Array.from(tabKinds("work")), ["work"]);
  assert.deepEqual(Array.from(tabKinds("chapter")), ["chapter"]);
  assert.deepEqual(Array.from(tabKinds("hidden")), ["exam"]);
  hidden.add("chapter");
  assert.deepEqual(Array.from(tabKinds("hidden")), ["chapter", "exam"]);
  const items = await buildAllChapterWorks([chapterCourse, { ...chapterCourse, courseId: "11" }]);
  assert.deepEqual(Array.from(items), ["10", "11"]);
  await assert.rejects(buildAllChapterWorks([chapterCourse, {}]), /读取不完整/);
});

function mockListRequests(fetch, online = true) {
  const reports = [], closed = [];
  const functions = loadAppFunctions(
    ["cxFetch", "chaoxingHttpsUrl", "isFetchNetworkError", "requestErrorMessage", "isLoginRedirect",
      "fetchWithFallback", "fetchWithLoginRetry", "isAuthFailure", "fetchStuWork", "fetchExams",
      "fetchCourseCatalog", "cxRequestScope", "trackCxNetworkError"],
    {
      ...courseCatalogGlobals(), fetch, AbortSignal, Headers, navigator: { onLine: online },
      location: { href: "https://example.test" }, readTelemetryConsent: () => "allow",
      setTimeout: (fn, ms) => setTimeout(fn, ms === 400 ? 0 : ms), clearTimeout,
      observeCxRequests: async () => (url, method) => ({
        reason: Promise.resolve("connection_reset"), close: () => closed.push(method)
      }),
      track: (event, fields) => reports.push(fields.error),
      parseExams: text => [text]
    },
    "let cxRequestObserver; const diagnosedCxErrors = new WeakSet();"
  );
  return { ...functions, reports, closed };
}

test("课程目录只读 POST 断线可重试，沿用原超时和表单，恢复后不报错", async () => {
  const calls = [];
  const app = mockListRequests(async (url, options) => {
    calls.push(options);
    if (calls.length === 1) throw new TypeError("Failed to fetch");
    return new Response("course-list");
  });
  const catalog = await app.fetchCourseCatalog({ tolerateErrors: false });
  assert.equal(catalog.courses.length, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].signal, calls[1].signal);
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(calls[1].credentials, "include");
  assert.deepEqual(app.closed, ["POST", "POST"]);
  assert.deepEqual(app.reports, []);
});

test("作业和考试分别在正文断线、网关临时错误时重试一次", async () => {
  let calls = 0;
  const app = mockListRequests(async () => {
    switch (++calls) {
      case 1: return { ok: true, status: 200, text: async () => { throw new TypeError("Failed to fetch"); } };
      case 2: return new Response("task-work");
      case 3: return new Response("passport2", { status: 503 });
      default: return new Response("task-exam");
    }
  });
  assert.equal(await app.fetchStuWork(), "task-work");
  assert.deepEqual(await app.fetchExams(), ["task-exam"]);
  assert.equal(calls, 4);
  assert.deepEqual(app.reports, []);
});

test("持续网络故障只报最终一次，离线、超时、取消和登录 POST 均不重放", async () => {
  const failed = new TypeError("Failed to fetch");
  const app = mockListRequests(async () => { throw failed; });
  await assert.rejects(app.fetchStuWork(), failed);
  assert.deepEqual(app.closed, ["GET", "GET"]);
  assert.deepEqual(app.reports, ["fetch_work_connection_reset"]);
  await assert.rejects(app.cxFetch("https://passport2.chaoxing.com/fanyalogin", { method: "POST" }), failed);
  assert.deepEqual(app.closed, ["GET", "GET", "POST"]);
  const offline = mockListRequests(async () => { throw failed; }, false);
  await assert.rejects(offline.fetchStuWork(), failed);
  assert.deepEqual(offline.closed, ["GET"]);
  assert.match(offline.requestErrorMessage(failed), /离线/);
  for (const name of ["TimeoutError", "AbortError"]) {
    const err = new DOMException("cancelled", name);
    const one = mockListRequests(async () => { throw err; });
    await assert.rejects(one.fetchStuWork(), err);
    assert.deepEqual(one.closed, ["GET"]);
    if (name === "TimeoutError") assert.match(one.requestErrorMessage(err), /超时/);
    else assert.deepEqual(one.reports, []);
  }
});

test("尊重 Retry-After，作业附属目录登录失效不触发账号登录", async () => {
  const app = mockListRequests(async () => new Response("passport2", {
    status: 503, headers: { "Retry-After": "30" }
  }));
  await assert.rejects(app.fetchStuWork(), /服务暂时不可用/);
  assert.deepEqual(app.closed, ["GET"]);
  let logins = 0;
  const { fetchCourseCatalog } = loadAppFunctions(["fetchCourseCatalog", "isAuthFailure", "fetchWithLoginRetry"], {
    AbortSignal, log() {}, ensureLoggedIn: async () => { logins++; },
    fetchWithFallback: async () => ({ ok: false, status: 401, text: "passport2" })
  });
  const catalog = await fetchCourseCatalog();
  assert.equal(catalog.courses.length, 0);
  assert.equal(catalog.authRequired, true);
  assert.equal(logins, 0);
});

test("课程名优先使用目录、作业自带名称，最后只复用相同课程和班级的旧名", () => {
  const { workCourseNames } = loadAppFunctions(["itemCourseKey", "workCourseNames"]);
  const items = ["1", "2", "3", "4"].map(clazzId => ({ courseId: "10", clazzId }));
  items[0].course = items[1].course = "自带名称";
  const result = workCourseNames(items, { "10_1": "新名称" }, {
    "10_1": "旧名", "10_2": "旧名", "10_3": "同班", "11_4": "其他课", "10_5": "其他班"
  });
  assert.deepEqual({ ...result }, { "10_1": "新名称", "10_2": "自带名称", "10_3": "同班" });
});

test("确认网页登录时不提交已保存账号，自动登录断网不误判密码失效", async () => {
  let reads = 0;
  const failed = new TypeError("Failed to fetch");
  for (const checkingWebLogin of [true, false]) {
    const { ensureLoggedIn } = loadAppFunctions(["ensureLoggedIn", "isFetchNetworkError"], {
      checkingWebLogin, log() {}, readSavedLogin: async () => { reads++; return {}; },
      cxLogin: async () => { throw failed; }, NeedLoginError: Error
    }, "let loginInflight = null, autoLoginTried = false, autoLoginOk = false;");
    await assert.rejects(ensureLoggedIn(), checkingWebLogin ? /网页/ : failed);
    assert.equal(reads, checkingWebLogin ? 0 : 1);
  }
});

test("首次失败隐藏空列表，刷新失败显示旧数据，切换页签不串提示", () => {
  const nodes = { "#error": {}, "#content": {}, "#loginCard": { style: {} } };
  const work = { label: "作业", failure: "网络异常", loaded: false };
  let kind = "work";
  const { syncLoadErrors } = loadAppFunctions(["syncLoadErrors"], {
    PIPELINES: { work, exam: {} }, activeTab: "work", tabKinds: () => [kind],
    $: name => nodes[name], setStatus() {}
  });
  syncLoadErrors();
  assert.equal(nodes["#content"].hidden, true);
  assert.match(nodes["#error"].textContent, /加载失败/);
  work.loaded = true;
  syncLoadErrors();
  assert.equal(nodes["#content"].hidden, false);
  assert.match(nodes["#error"].textContent, /仍显示上次的数据/);
  kind = "exam";
  syncLoadErrors();
  assert.equal(nodes["#error"].hidden, true);
});

test("逐课扫描断线后停止继续请求，向上保留原始网络错误", async () => {
  const error = new TypeError("Failed to fetch");
  let calls = 0;
  const fail = async () => { calls++; throw error; };
  const { buildAllTasks, buildAllChapterWorks } = loadAppFunctions(
    ["buildAllTasks", "buildAllChapterWorks", "mapTaskStatuses", "isNeedLogin", "isFetchNetworkError"],
    { fetchTasksForCourse: fail, fetchChapterWorksForCourse: fail, log() {} }
  );
  const courses = Array.from({ length: 8 }, (_, courseId) => ({ courseId }));
  await assert.rejects(buildAllTasks(courses), err => err === error);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(buildAllChapterWorks(courses), err => err === error);
  assert.ok(calls > 0 && calls <= 3);
});

test("逐课任务列表认证失败后自动登录并重试原请求", async () => {
  let loads = 0, logins = 0, warms = 0;
  const { fetchTasksForCourse } = loadAppFunctions(
    ["cxUrl", "isAuthFailure", "fetchWithLoginRetry", "fetchTasksForCourse"],
    {
      fetchWithFallback: async () => ++loads === 1
        ? { text: "passport2 用户登录", ok: false, status: 403 }
        : { text: JSON.stringify({ result: 1, data: { activeList: [] } }), ok: true, status: 200 },
      ensureLoggedIn: async () => { logins++; },
      warmChaoxing: async () => { warms++; },
      parseActiveTasks: (data, courseId, clazzId) => [{ courseId, clazzId, taskId: "task-1" }],
      log: () => {}
    },
    'const TASK_FID = "405";\n' +
    'const TASK_LIST_URL = "https://mobilelearn.chaoxing.test/list";\n' +
    'const SIGNIN_PAGE = "https://mobilelearn.chaoxing.test/signin";'
  );
  const items = await fetchTasksForCourse("course-1", "class-1");
  assert.equal(loads, 2);
  assert.equal(logins, 1);
  assert.equal(warms, 0);
  assert.equal(items.length, 1);
  assert.equal(items[0].courseId, "course-1");
  assert.equal(items[0].clazzId, "class-1");
});

test("作业与任务同时失效时保存凭据登录只执行一次", async () => {
  const calls = { work: 0, catalog: 0 };
  let savedReads = 0, loginCalls = 0, warmCalls = 0;
  let releaseLogin;
  const loginGate = new Promise(resolve => { releaseLogin = resolve; });
  const { fetchStuWork, fetchCourseCatalog } = loadAppFunctions(
    ["isAuthFailure", "fetchWithLoginRetry", "fetchStuWork", "fetchCourseCatalog", "ensureLoggedIn"],
    {
      ...courseCatalogGlobals(),
      fetchWithFallback: async url => {
        const kind = url.includes("/work/stu-work") ? "work" : "catalog";
        calls[kind]++;
        return calls[kind] === 1
          ? { text: "passport2 用户登录", ok: false, status: 401 }
          : { text: kind === "work" ? "task-work goTask" : "course-list 课程", ok: true, status: 200 };
      },
      readSavedLogin: async () => { savedReads++; return { simulated: true }; },
      cxLogin: async () => { loginCalls++; await loginGate; },
      warmChaoxing: async () => { warmCalls++; },
      track: () => {}
    },
    "let autoLoginTried = false;\nlet autoLoginOk = false;\nlet loginInflight = null;\nlet checkingWebLogin = false;\n" +
    "const diagnosedCxErrors = new WeakSet();"
  );
  const pending = Promise.all([fetchStuWork(), fetchCourseCatalog({ tolerateErrors: false })]);
  await new Promise(resolve => setImmediate(resolve));
  const concurrentLoginCalls = loginCalls;
  releaseLogin();
  const [workHtml, catalog] = await pending;
  assert.equal(concurrentLoginCalls, 1);
  assert.equal(savedReads, 1);
  assert.deepEqual(calls, { work: 2, catalog: 2 });
  assert.equal(warmCalls, 0);
  assert.equal(workHtml, "task-work goTask");
  assert.equal(catalog.courses.length, 1);
});

test("共用认证重试保留二次失败后的页面预热回退", async () => {
  let loads = 0, logins = 0, warms = 0;
  const { fetchWithLoginRetry } = loadAppFunctions(
    ["isAuthFailure", "fetchWithLoginRetry"],
    {
      ensureLoggedIn: async () => { logins++; },
      warmChaoxing: async () => { warms++; }
    }
  );
  const result = await fetchWithLoginRetry(async () => {
    loads++;
    return loads <= 2
      ? { text: "passport2 用户登录", ok: false, status: 401 }
      : { text: "ok", ok: true, status: 200 };
  }, "https://example.test/warm");
  assert.equal(result.ok, true);
  assert.equal(loads, 3);
  assert.equal(logins, 1);
  assert.equal(warms, 1);
});

test("认证重试失败保留强制与静默刷新的错误语义", async () => {
  const P = { inflight: null, flags: {}, loaded: true, label: "任务" };
  const failures = [];
  let loginCalls = 0, loadCalls = 0;
  const { createEnsure, fetchWithLoginRetry } = loadAppFunctions(
    ["isAuthFailure", "fetchWithLoginRetry", "createEnsure"],
    {
      PIPELINES: { task: P },
      readCache: () => null, isCacheFresh: () => false,
      ensureLoggedIn: async () => {
        loginCalls++;
        const error = new Error("模拟登录失效");
        error.name = "NeedLoginError";
        throw error;
      },
      handleLoginFailure: async (error, options) => { failures.push({ error, options }); return true; },
      setRefreshPill: () => {}, setLoadingFor: () => {}, syncLoadErrors: () => {}, log: () => {}
    }
  );
  const ensure = createEnsure("task", {
    fetchAndApply: () => fetchWithLoginRetry(async () => {
      loadCalls++;
      return { text: "passport2 用户登录", ok: false, status: 401 };
    })
  });
  await ensure({ force: true });
  await ensure({ silent: true });
  assert.equal(loginCalls, 2);
  assert.equal(loadCalls, 2);
  assert.equal(failures.length, 2);
  assert.equal(failures[0].options.silent, false);
  assert.equal(failures[0].options.treatAsForce, true);
  assert.equal(failures[1].options.silent, true);
  assert.equal(failures[1].options.treatAsForce, false);
  assert.ok(failures.every(failure => failure.options.loaded && failure.options.label === "任务"));
  assert.equal(P.inflight, null);
  assert.equal(P.flags.silent, false);
  assert.equal(P.flags.force, false);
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

test("介绍页披露全部清单权限且两页一致说明网络诊断用途", () => {
  const manifest = JSON.parse(fs.readFileSync(require.resolve("./manifest.json"), "utf8"));
  const intro = fs.readFileSync(require.resolve("./site/extension.html"), "utf8");
  const privacy = fs.readFileSync(require.resolve("./site/privacy.html"), "utf8");
  for (const permission of manifest.permissions) {
    const marker = `<code>${permission}</code>`;
    assert.ok(intro.includes(marker), `介绍页遗漏权限 ${permission}`);
  }
  const usage = /webRequest<\/code>.*当前扩展页发出的学习通请求的网络失败原因/;
  assert.match(intro, usage);
  assert.match(privacy, usage);
});
