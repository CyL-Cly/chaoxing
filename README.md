# 学习通作业聚合

一个适用于 Edge / Chrome 的 Manifest V3 浏览器扩展，将学习通各门课程的作业、章节测验、考试和课堂任务汇总到同一个页面，点击即可打开对应的学习通页面。

## 功能

- 按课程聚合作业、考试，以及签到、讨论、随堂练习、投票等课堂任务。
- 「章节」页汇总学习通「学习记录 → 章节测验」中的作业。可按章节名搜索，勾选「仅看任务点」排除非任务点测验。点击条目打开所在章节，已关闭的章节会打开本课测验列表。
- 章节测验按课程和章节顺序排列。「已查看」仍计入未完成。学习通的统计页未提供截止时间，具体提交期限以课程页面为准。
- 支持搜索、筛选、排序、隐藏和恢复条目。
- 右键课程名或条目，选择「隐藏整个课程」，即可隐藏该班级在四个页签下的现有和新增内容。在「已隐藏」中点击「恢复课程」可重新显示，之前单独隐藏的条目仍会保留。
- 优先打开电脑版页面，提供本地缓存和手动刷新。
- 支持浅色 / 深色主题、可关闭的点击动效和升级后的更新日志。

扩展只提供信息聚合与导航，不代答、不代交、不修改学习进度。非学习通官方产品。

## 安装与使用

- 商店安装：[Edge 附加组件](https://microsoftedge.microsoft.com/addons/detail/ocagfglinciobakiaicbfnnnfpffhnmb)。
- 本地安装：下载或克隆本仓库，在 `edge://extensions` 或 `chrome://extensions` 开启开发者模式，选择「加载解压缩的扩展」，加载仓库根目录。

在浏览器中登录学习通，或使用扩展内的登录入口，然后点击工具栏图标打开面板并刷新列表。

## 开发与打包

需要 Node.js、npm 和 Python 3。

```bash
npm ci
npm test
python publish.py --rebuild
```

构建结果为 `dist/` 和 `learning-extension-<版本号>.zip`。`--rebuild` 使用当前版本，不递增版本号；也可加载 `dist/` 测试构建产物。

发布新版本时，先在 `changelog.json` 中添加下一版本的更新说明，再运行 `python publish.py`，脚本会递增版本号并生成发布包。运行 `python changelog_tool.py` 可单独校验更新日志。

## 隐私与反馈

课程数据缓存在本机；选择记住登录时，凭据加密保存在本机。首次同意后会发送匿名使用事件，升级后会读取公开更新日志。详情见[隐私政策](site/privacy.html)和[用户协议](site/agreement.html)。

问题与建议请提交 [Issue](https://github.com/CyL-Cly/chaoxing/issues)。点击动效使用 [ba-click-fx](https://github.com/CialloKing/ba-click-fx)（MIT）。
