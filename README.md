# CN 练习站

面向个人计算机网络备考的现代题库 × Obsidian 笔记联动工作台。

- **线上入口**：<https://dou307.github.io/cn-exercises/>
- **跨设备同步**：前往网页「同步与设置」，在手机和电脑分别连接同一 GitHub 私有仓库（默认 `dou307/cn-exercises-progress`）即可自动合并作答、收藏、草稿、知识点与已学状态；详见 [首次连接说明](docs/设备同步.md)。

## 主要功能

- **双主题工作台（亮色纸质 / 暗色 Slate）**：左侧可折叠章节导航 + 顶部 `Ctrl+K` 全局命令面板 + 专注模式 + 键盘快捷键（`A–D`/`1–4`、`Enter`、`←`/`→`、`S`、`R`、`N`、`I`、`T`、`Z`、`[`、`?`）。
- **本地 Obsidian 笔记双向联动**：启动本机只读服务后，线上页面和本地页面均可直连本机 Obsidian 计网笔记（`1-概述.md` 至 `7-网络安全.md`），支持笔记库全文搜索、章节阅读页挂接 100% 映射的小节关联题目抽屉、以及做题页右侧三合一工作台实时对照笔记正文。笔记目录在运行时自动探测（也可通过 `CN_NOTES_DIR` 或 `--notes-dir` 指定），笔记正文与配图**绝不上传至公开仓库**。
- **笔记联动 AI 助教**：支持多轮追问、流式回答（本机同源代理至 `127.0.0.1:3425`，默认模型 `auto/gpt-6-luna`）、自动引用当前题关联的最多 2 个笔记小节、核心知识点一键存到本题，以及盲答模式下的独立防剧透上下文。
- **零基础冲刺路线图 & 艾宾浩斯遗忘曲线**：按 4 阶段 / 7 章给出通关判定、日初稳定每日目标，错题与到期题自动进入盲答防剧透队列（隐藏旧答案、历史 AI 与旧草稿并提供防覆盖提醒），支持 16 组多槽位会话快照。
- **模拟考试与学习统计**：4 套预设 + 自定义组卷（自动排除争议题与非单选），含未完成/超时旧卷冲突保护与倒计时；统计页提供 24 周作答热力图、薄弱知识点 Top 12 与模拟考历史。
- **向下兼容旧版数据与链接**：继续使用 `cn-exercises-20261023-v1`（`?test` 测试模式完全分区隔离且禁用远端同步）及 `cn-exercises-v1` 导入导出格式；旧版 `?q=cn-1-001` 直达链接自动迁移至 `#/q/cn-1-001`。

## 本地启动与开机静默自启（启用 Obsidian 笔记 + AI 助手）

在仓库根目录执行（默认监听 `127.0.0.1:8766`，与 OS 练习站的 `8765` 互不冲突）：

```powershell
# 前台临时启动（自动构建 dist/ 并探测本地 Obsidian CN 笔记目录）
.\scripts\start.ps1 -Port 8766

# 或配置为 Windows 登录静默后台自启（推荐，配置后直接访问线上或本地页面均可实时直连笔记与 AI）
.\scripts\install-autostart.ps1

# 取消开机自启并停止本仓库后台服务
.\scripts\uninstall-autostart.ps1
```

启动后可打开 <http://127.0.0.1:8766/app/>，或直接访问线上 <https://dou307.github.io/cn-exercises/>。不能直接双击打开 `app/index.html`，因为题库数据通过 HTTP 加载。本机接口仅放行 `https://dou307.github.io` 与当前监听端口的本机同源请求。

## 数据与审核口径

- 来源：`jlshdsdk/kaoyan-408-networks` 固定提交 `4efa1e80be9d44b9485c6b2420fc26be01c0deca`，原始快照在 `vendor/`，全部文件哈希在 `data/source-manifest.json`。
- 第 1～6 章从六个 `quiz.html` 提取 **641 个题块**；第 7 章（网络安全）由本站原创补充 **24 题**（18 单选、6 综合），全站合计 **665 题**（630 题可计分：537 单选自动判分 + 93 自评；35 题争议不计分）。
- **641 道来源题已逐题核查**：324 题结论成立、270 题附前提或解析提示、12 题已勘误（须按复核结论自评）、35 题仍有争议（保留原答案与详细说明，不计入作答分母与模考抽题）。审核针对固定网页快照，**未与原书扫描页或官方真题逐题比对**。
- 35 道争议题逐题分类和上游图片字节核查见 [迁移核查](docs/35道争议题原因与迁移核查.md)。
- 第三方来源原声明为个人学习、不商用、不再分发；保留原声明，不授予额外许可。

## 维护与验证

```powershell
python -X utf8 scripts/verify.py
python -X utf8 scripts/recheck_checks.py
python -X utf8 scripts/build_pages.py
python -X utf8 -m unittest discover -s tests -p 'test_*.py' -v
node --test tests/state.test.cjs tests/sync.test.cjs
node --check app/state.js
node --check app/sync.js
```

`build_pages.py` 打包完成后会自动扫描 `dist/` 文本产物，阻断任何本机绝对路径或访问令牌泄漏。不要手动编辑 `vendor/` 原文或生成的 `data/questions.json` 等基线数据。

详见 [48道争议题重点复核](docs/48道争议题重点复核.md)、[全题库逐题审核](docs/全题库逐题审核.md)、[来源与边界](docs/来源与边界.md)、[第一章首轮复核](docs/第一章逐题复核.md) 和 [实施记录](docs/实施记录.md)。
