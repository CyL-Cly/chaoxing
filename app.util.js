"use strict";

// ============ 纯工具函数（无 DOM 依赖） ============

// 这些函数是查询串解析、截止时间推算/展示与缓存时长文案的正确性核心，
// 独立成文件以便用 Node 内置 test runner 做零依赖单元测试（见 tests.js，
// npm test）。扩展页仍以经典 <script> 按序引入（app.html 中先于 app.js），
// 不引入模块系统和打包步骤。

// 解析查询串为 { key: value } 对象（重复 key 后者覆盖前者，与原实现一致）
function parseQuery(str) {
  const out = {};
  new URLSearchParams(str).forEach((v, k) => (out[k] = v));
  return out;
}

// 从「剩余218小时9分钟」这类文案解析剩余毫秒数：
// 支持 天 / 小时 / 时 / 分钟 / 分 / 秒 组合；命中「已截止/已结束/已过期」返回 0；
// 无文案或无法识别返回 null（表示没有有效截止时间）。
function parseRemainMs(text) {
  if (!text) return null;
  const s = String(text).trim();
  if (!s) return null;
  if (/已截止|已结束|已过期|已失效|已关闭/.test(s)) return 0;
  const unitMs = { 天: 86400000, 小时: 3600000, 时: 3600000, 分钟: 60000, 分: 60000, 秒: 1000 };
  const re = /(\d+(?:\.\d+)?)\s*(天|小时|时|分钟|分|秒)/g;
  let total = null;
  let m;
  while ((m = re.exec(s)) !== null) {
    total = (total || 0) + parseFloat(m[1]) * unitMs[m[2]];
  }
  return total;
}

// 剩余毫秒 -> 紧凑文案，如 "剩218小时9分"
function formatRemain(ms) {
  if (ms == null) return "";
  if (ms <= 0) return "已截止";
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `剩${days}天${hours}小时`;
  if (hours > 0) return `剩${hours}小时${mins}分`;
  if (mins > 0) return `剩${mins}分`;
  return "不足1分钟";
}

// 相对时间文案：秒 / 分钟 / 小时
function formatAgo(ms) {
  if (!isFinite(ms) || ms < 0) return "";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return sec + " 秒前";
  const min = Math.floor(sec / 60);
  if (min < 60) return min + " 分钟前";
  return Math.floor(min / 60) + " 小时前";
}

// Chrome 版本号：1-4 段十进制整数，非零段不能有前导零。
function versionParts(version) {
  if (typeof version !== "string" || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,3}$/.test(version)) return null;
  const parts = version.split(".").map(Number);
  return parts.some(n => !Number.isSafeInteger(n) || n > 65535) ? null : parts;
}

function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  if (!left || !right) throw new Error("非法版本号");
  for (let i = 0; i < 4; i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff < 0 ? -1 : 1;
  }
  return 0;
}

// 取 (fromVersion, toVersion] 内的更新说明，最新版本在前。
// 远端 JSON 是不可信输入：这里同时过滤结构非法、重复版本和空更新项。
function releasesBetween(releases, fromVersion, toVersion) {
  if (!Array.isArray(releases) || !versionParts(fromVersion) || !versionParts(toVersion)) return [];
  const seen = new Set();
  const selected = [];
  for (const release of releases) {
    if (!release || typeof release !== "object" || !versionParts(release.version)) continue;
    if (seen.has(release.version) || !Array.isArray(release.changes) || !release.changes.length) continue;
    const changes = release.changes.filter(text => typeof text === "string" && text.trim()).map(text => text.trim());
    if (!changes.length) continue;
    let afterFrom;
    let atOrBeforeTo;
    try {
      afterFrom = compareVersions(release.version, fromVersion) > 0;
      atOrBeforeTo = compareVersions(release.version, toVersion) <= 0;
    } catch (e) {
      continue;
    }
    if (!afterFrom || !atOrBeforeTo) continue;
    seen.add(release.version);
    selected.push({ version: release.version, changes });
  }
  return selected.sort((a, b) => compareVersions(b.version, a.version));
}

// 课堂活动是否已结束。彩图 = 有效；灰图 = 过期；logo 缺失时按 status 判（2 = 已结束，其余视为有效）。
// 活动列表接口的 logo 规则通用：active_type_N_blue.png / active_type_N.png = 有效，active_type_N_gray.png = 过期。
function isTaskExpired(logo, status) {
  const file = String(logo || "");
  if (file.includes("_gray.png")) return true;
  if (file) return false;
  return Number(status) === 2;
}

// 课堂活动类型标签（与 stuActiveList 页 aria-label 同源）。
// 2 签到 / 74 签退 / 4 抢答 / 5+50 主题讨论 / 11 选人 / 14 问卷 / 23 评分 /
// 35 分组任务·个人任务 / 42 随堂练习 / 43 投票 / 68 互动练习 / 82 分组讨论。
const TASK_TYPE_LABELS = {
  2: "签到",
  74: "签退",
  4: "抢答",
  5: "主题讨论",
  50: "主题讨论",
  11: "选人",
  14: "问卷",
  23: "评分",
  42: "随堂练习",
  43: "投票",
  68: "互动练习",
  82: "分组讨论"
};

// 35 的分组/个人形态由 item 字段区分：isnorm=1 且非个人任务 = 分组任务，其余 = 个人任务。
function taskTypeLabel(activeType, item) {
  const t = Number(activeType);
  if (t === 35) {
    const grouped = item && Number(item.isnorm) === 1 && Number(item.isSpecialPersonalTask) === 0;
    return grouped ? "分组任务" : "个人任务";
  }
  return TASK_TYPE_LABELS[t] || "活动";
}

// 学生完成状态与活动结束状态分开保存：done / pending / unknown。
// 42、14 看提交；5、50 看回复；其他课堂活动没有这套状态。
function taskCompletionKind(activeType) {
  const t = Number(activeType);
  if (t === 42 || t === 14) return "submit";
  if (t === 5 || t === 50) return "reply";
  return "";
}

function taskCompletionLabel(activeType, completion) {
  const kind = taskCompletionKind(activeType);
  if (!kind) return "";
  if (completion === "done") return kind === "submit" ? "已提交" : "已回复";
  if (completion === "pending") return kind === "submit" ? "未提交" : "未回复";
  return "状态未知";
}

// 与学习通作答页一致：pptUserAttend.status=3 才是已提交；没有参与记录是未提交。
function quizCompletion(data) {
  if (!data || Number(data.result) !== 1 || !data.data || typeof data.data !== "object") return "unknown";
  return data.data.pptUserAttend && Number(data.data.pptUserAttend.status) === 3 ? "done" : "pending";
}

// 讨论页 window.obj.user 是单行 JSON，后面紧跟 topic；只取 puid，不保存姓名等资料。
function parseDiscussionUserPuid(html) {
  const match = /\buser\s*:\s*(\{[^\r\n]*\})\s*,\s*\r?\n\s*topic\s*:/.exec(String(html || ""));
  if (!match) return "";
  try {
    const puid = JSON.parse(match[1]).puid;
    return /^\d+$/.test(String(puid || "")) ? String(puid) : "";
  } catch (e) {
    return "";
  }
}

// 官方模板使用 createrPuid；create_puid/puid 是兼容兜底。二级回复也算回复过。
function isOwnDiscussionReply(reply, puid) {
  if (!reply || !/^\d+$/.test(String(puid || ""))) return false;
  const own = String(puid);
  const matches = item => {
    if (!item || typeof item !== "object") return false;
    const author = item.createrPuid != null ? item.createrPuid : item.create_puid != null ? item.create_puid : item.puid;
    return author != null && String(author) === own;
  };
  return matches(reply) || (Array.isArray(reply.second_data) && reply.second_data.some(matches));
}

// 扩展页按经典脚本引入时挂全局；Node 测试走 CommonJS 导出
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    parseQuery, parseRemainMs, formatRemain, formatAgo, versionParts, compareVersions, releasesBetween,
    isTaskExpired, taskTypeLabel, taskCompletionKind, taskCompletionLabel, quizCompletion,
    parseDiscussionUserPuid, isOwnDiscussionReply
  };
}
