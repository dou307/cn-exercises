/**
 * CN 练习站全链路 Playwright Chrome 端到端回归与多端视觉截图验收脚本。
 * 运行前请启动 scripts/serve.py（默认 http://127.0.0.1:8766/）。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const BASE = (process.env.BASE_URL || "http://127.0.0.1:8766").replace(/\/+$/, "");
const APP_URL = `${BASE}/app/?test`;
const SHOT_DIR = path.resolve(__dirname, "../../_work/upgrade-2026-12-16");
const CHROME_PATH = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

fs.mkdirSync(SHOT_DIR, { recursive: true });

async function checkNoOverflow(page, label) {
  const res = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert(
    res.scrollWidth <= res.clientWidth + 2,
    `[${label}] 检测到横向溢出: scrollWidth=${res.scrollWidth} > clientWidth=${res.clientWidth}`
  );
}

async function runLegacyTokenMigrationTest(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const githubCalls = [];

  await page.route("https://api.github.com/**", async (route) => {
    githubCalls.push(route.request().method() + " " + route.request().url());
    const req = route.request();
    if (req.method() === "GET") {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ message: "Not Found" }),
      });
    } else {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ content: { sha: "mock-sha-1" } }),
      });
    }
  });

  try {
    // 预置旧版持久同步配置与令牌（非 ?test 正式环境）
    await page.goto(`${BASE}/app/#/settings`, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem("cn-exercises-20261023-v1-sync-config", JSON.stringify({
        repository: "dou307/cn-exercises-progress",
        remember: true,
      }));
      localStorage.setItem("cn-exercises-20261023-v1-sync-token", "dummy_legacy_tok_for_e2e");
    });

    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#settingsSyncStatus");

    // 迁移后旧版持久令牌必须立即清除，且新键持有令牌
    const afterMigrate = await page.evaluate(() => ({
      legacyLocal: localStorage.getItem("cn-exercises-20261023-v1-sync-token"),
      legacySession: sessionStorage.getItem("cn-exercises-20261023-v1-sync-token"),
      newLocal: localStorage.getItem("cn-exercises:github-token"),
      settings: JSON.parse(localStorage.getItem("cn-exercises:settings:v1") || "{}"),
    }));
    assert.equal(afterMigrate.legacyLocal, null, "迁移后未清除旧版 localStorage 持久令牌");
    assert.equal(afterMigrate.legacySession, null, "迁移后旧版 sessionStorage 令牌未清理");
    assert.equal(afterMigrate.newLocal, "dummy_legacy_tok_for_e2e", "旧版持久令牌未成功迁移到新键");
    assert.equal(afterMigrate.settings.syncLegacyMigrated, true, "未写入旧令牌迁移完成标记");

    // 勾选“仅本次标签页会话保存”并点击保存并同步
    const sessionCheckbox = page.locator("label.setting-check-row input[type='checkbox']").first();
    await sessionCheckbox.check();
    await page.locator("form button[type='submit']").click();
    await page.waitForTimeout(300);

    const afterSessionOnly = await page.evaluate(() => ({
      legacyLocal: localStorage.getItem("cn-exercises-20261023-v1-sync-token"),
      newLocal: localStorage.getItem("cn-exercises:github-token"),
      newSession: sessionStorage.getItem("cn-exercises:github-token"),
    }));
    assert.equal(afterSessionOnly.legacyLocal, null, "切仅本次会话后旧持久键仍残留");
    assert.equal(afterSessionOnly.newLocal, null, "切仅本次会话后新持久键仍残留");
    assert.equal(afterSessionOnly.newSession, "dummy_legacy_tok_for_e2e", "切仅本次会话后 sessionStorage 未持有令牌");

    // 模拟关闭标签页再重新打开：清空 sessionStorage 后刷新，令牌绝不可从旧键复活
    await page.evaluate(() => {
      sessionStorage.clear();
      // 即便有外部残留写回旧键，由于已设迁移标记，也不允许复活
      localStorage.setItem("cn-exercises-20261023-v1-sync-token", "stale_zombie_tok");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#settingsSyncStatus");
    const afterReopen = await page.evaluate(() => ({
      newLocal: localStorage.getItem("cn-exercises:github-token"),
      newSession: sessionStorage.getItem("cn-exercises:github-token"),
      legacyLocal: localStorage.getItem("cn-exercises-20261023-v1-sync-token"),
      btnText: document.querySelector("form button[type='submit']")?.textContent || "",
    }));
    assert.equal(afterReopen.newLocal, null, "重开后令牌复活至 localStorage");
    assert.equal(afterReopen.newSession, null, "重开后令牌复活至 sessionStorage");
    assert.equal(afterReopen.legacyLocal, null, "重开后残留旧键未清理");
    assert(afterReopen.btnText.includes("连接并同步"), `重开后仍显示已连接状态: ${afterReopen.btnText}`);
    assert(githubCalls.length >= 1, "正式上下文同步模拟未被触发");
    console.log("PASS 0: legacy token one-time migration, session-only cleanup & anti-resurrection");
  } finally {
    await ctx.close();
  }
}

async function run() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });

  const errors = [];
  const failedRequests = [];
  const abortedRequests = [];

  try {
    // 0. 独立正式上下文回归：旧令牌迁移与仅本次会话隐私清理
    await runLegacyTokenMigrationTest(browser);

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const githubCallsInTest = [];
    await page.route("https://api.github.com/**", async (route) => {
      githubCallsInTest.push(route.request().url());
      await route.abort();
    });

    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });
    page.on("response", (resp) => {
      if (resp.status() >= 400 && !resp.url().includes("favicon")) {
        failedRequests.push(`${resp.status()} ${resp.url()}`);
      }
    });
    page.on("requestfailed", (req) => {
      if (req.url().includes("favicon")) return;
      abortedRequests.push(`${req.failure()?.errorText || "failed"} ${req.url()}`);
    });

    // 1. 预置正式令牌与正式进度，验证 ?test 完全隔离且零 GitHub 同步请求 + 旧版 ?q= URL 兼容
    await page.goto(APP_URL, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem("cn-exercises:github-token", "prod_tok_must_not_be_used");
      localStorage.setItem("cn-exercises-20261023-v1-sync-token", "prod_legacy_must_not_be_used");
      localStorage.setItem("cn-exercises-20261023-v1", JSON.stringify({
        version: 1, studied: { "1": true }, records: {}, stars: {}, drafts: {}, clocks: {}, savedNotes: {}, dailyActivity: {},
      }));
    });

    await page.goto(`${BASE}/app/?test&q=cn-1-001`, { waitUntil: "networkidle" });
    await page.waitForSelector(".question-card[data-qid='cn-1-001']");
    assert(page.url().includes("#/q/cn-1-001"), `旧版 ?q= 未正确映射到 hash 路由: ${page.url()}`);
    assert(page.url().includes("?test"), "旧版链接迁移时丢失了 ?test 隔离参数");
    assert.equal(githubCallsInTest.length, 0, "?test 模式触发了正式 GitHub 同步网络请求");
    console.log("PASS 1: ?test prod-token isolation, zero GitHub calls & legacy ?q= route migration");

    // 2. 首页（浅色 1440px）与 Obsidian 直连徽标
    await page.goto(`${APP_URL}#/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".home-hero");
    await page.waitForFunction(() => document.querySelector("#notesStatusBtn")?.classList.contains("is-online"), { timeout: 6000 });
    const homeText = await page.locator("main").innerText();
    assert(homeText.includes("665") && homeText.includes("计算机网络练习站"), "首页缺少核心标题或 665 题数");
    assert.equal(await page.locator(".chapter-card").count(), 7, "首页应展示全部 7 章卡片");
    await checkNoOverflow(page, "home-light-1440");
    await page.screenshot({ path: path.join(SHOT_DIR, "01-home-light-1440.png"), fullPage: false });
    console.log("PASS 2: home workbench light 1440px & Obsidian online badge");

    // 3. 本地 Obsidian 笔记库 + 全文搜索 + 双向题目联动抽屉
    await page.goto(`${APP_URL}#/notes`, { waitUntil: "networkidle" });
    await page.waitForSelector(".notes-status.online");
    const statusText = await page.locator(".notes-status").innerText();
    assert(statusText.includes("已实时直连 Obsidian"), `笔记库在线状态文案异常: ${statusText}`);
    await page.fill(".notes-search-input", "拥塞控制");
    await page.waitForSelector(".notes-search-hit", { timeout: 6000 });
    assert((await page.locator(".notes-search-hit").count()) >= 1, "本地笔记全文搜索无结果");

    await page.goto(`${APP_URL}#/notes/4`, { waitUntil: "networkidle" });
    await page.waitForSelector(".notes-article .md-heading");
    await page.waitForSelector(".note-topic-pill");
    const pillCount = await page.locator(".note-topic-pill").count();
    assert(pillCount >= 5, `第 4 章笔记应挂载多个双向题目联动胶囊，实际=${pillCount}`);
    const imgLoaded = await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll(".notes-article img.md-img")];
      if (!imgs.length) return false;
      imgs[0].scrollIntoView();
      await new Promise((r) => setTimeout(r, 400));
      return imgs.some((img) => img.complete && img.naturalWidth > 0);
    });
    assert(imgLoaded, "本地 Obsidian 笔记配图未成功加载");
    await page.locator(".note-topic-pill").first().click();
    await page.waitForSelector(".note-topic-drawer .note-topic-question");
    await checkNoOverflow(page, "notes-reader-1440");
    await page.screenshot({ path: path.join(SHOT_DIR, "02-notes-reader-light-1440.png"), fullPage: false });
    console.log(`PASS 3: Obsidian notes hub, live search, images & bidirectional topic drawer (${pillCount} pills)`);

    // 4. 第 3 章零基础引导卡 + 核心速览 + 筛选视图切换
    await page.goto(`${APP_URL}#/ch/3`, { waitUntil: "networkidle" });
    await page.waitForSelector(".chapter-abstract-box summary");
    await page.click(".chapter-abstract-box summary");
    await page.waitForSelector(".chapter-abstract-body .md-callout, .chapter-abstract-body p", { timeout: 6000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "03-chapter3-guide-1440.png"), fullPage: false });
    await page.getByRole("button", { name: "按笔记考点" }).click();
    await page.waitForSelector(".topic-group-head");
    console.log("PASS 4: chapter 3 guide, 2-min Obsidian preview & dual grouping");

    // 5. 做题页：排除法、提交、右侧内嵌 Obsidian 笔记对照 + 真实 AI 助手（auto/gpt-6-luna）+ 一键存知识点
    await page.goto(`${APP_URL}#/q/cn-1-001`, { waitUntil: "networkidle" });
    await page.waitForSelector(".question-card[data-qid='cn-1-001']");
    await page.locator(".opt[data-pick='C'] .opt-elim-btn").click({ force: true });
    assert(await page.locator(".opt[data-pick='C']").evaluate((n) => n.classList.contains("is-eliminated")), "选项排除法未生效");
    await page.locator(".opt[data-pick='A']").click();
    await page.locator("#submitBtn").click();
    await page.waitForSelector(".result.bad");
    await page.locator(".topic-pill").first().click();
    await page.waitForFunction(
      () => {
        const el = document.querySelector(".notes-pane-body");
        return Boolean(el && !el.textContent.includes("正在读取") && el.querySelector(".md-heading, .md-callout, ul, p"));
      },
      { timeout: 6000 }
    );
    await checkNoOverflow(page, "practice-obsidian-1440");
    await page.screenshot({ path: path.join(SHOT_DIR, "04-practice-obsidian-1440.png"), fullPage: false });

    // 切到右侧 AI 助手并实测真实 auto/gpt-6-luna 流式回答
    await page.locator(".work-tab[data-work-tab='ai']").click();
    await page.locator(".ai-actions button", { hasText: "快捷讲解" }).click();
    await page.waitForSelector(".ai-msg.is-assistant:not(:has(.ai-streaming))", { timeout: 45000 });
    const ragCount = await page.locator(".ai-rag-badge").count();
    assert(ragCount >= 1, "开启本地笔记联动后未显示参考笔记 RAG 徽标");
    const aiPoints = page.locator(".ai-point-item button");
    assert((await aiPoints.count()) >= 1, "AI 回答未能提取可一键保存的核心知识点按钮");
    await aiPoints.first().click();
    await page.waitForSelector(".saved-notes .saved-note-item");
    await page.screenshot({ path: path.join(SHOT_DIR, "05-practice-ai-rag-1440.png"), fullPage: false });
    console.log("PASS 5: practice card, elimination, right-pane Obsidian notes, live AI RAG & saved question note");

    // 6. 验证勘误题（cn-3-015）+ 更正自评遗忘曲线可逆性 + 争议题（cn-1-006）
    await page.goto(`${APP_URL}#/q/cn-3-015`, { waitUntil: "networkidle" });
    await page.waitForSelector(".question-card[data-qid='cn-3-015']");
    assert((await page.locator(".qhead").innerText()).includes("已勘误"), "cn-3-015 未显示已勘误标记");
    // 预置连对 2 次的遗忘曲线节点，验证本次自评对(->3) -> 更正为错(->0) -> 再更正回对(恢复->3)
    await page.evaluate(() => {
      localStorage.setItem("cn-exercises-test:ebbinghaus:v1", JSON.stringify({
        "cn-3-015": { streak: 2, lastAt: Date.now() - 86400000, dueAt: Date.now() - 1000, lastAttemptCount: 0 },
      }));
    });
    await page.fill("#draft-cn-3-015", "CRC 余数 0 只代表未检出差错");
    await page.click("#revealBtn");
    await page.waitForSelector(".source-answer-fold");
    await page.getByRole("button", { name: "自评：我做对了" }).click();
    await page.waitForSelector(".result.ok");
    const ebFirstRight = await page.evaluate(() => JSON.parse(localStorage.getItem("cn-exercises-test:ebbinghaus:v1"))["cn-3-015"]);
    assert.equal(ebFirstRight.streak, 3, `自评做对后 streak 应升至 3，实际=${ebFirstRight.streak}`);
    await page.waitForTimeout(30);
    await page.getByRole("button", { name: "更正本轮自评" }).click();
    await page.waitForSelector(".result.bad");
    const ebWrong = await page.evaluate(() => JSON.parse(localStorage.getItem("cn-exercises-test:ebbinghaus:v1"))["cn-3-015"]);
    assert.equal(ebWrong.streak, 0, "更正为错后 streak 应归 0");
    await page.waitForTimeout(30);
    await page.getByRole("button", { name: "更正本轮自评" }).click();
    await page.waitForSelector(".result.ok");
    const ebBackRight = await page.evaluate(() => JSON.parse(localStorage.getItem("cn-exercises-test:ebbinghaus:v1"))["cn-3-015"]);
    assert.equal(ebBackRight.streak, 3, `再次更正回对后 streak 应可逆恢复为 3，实际=${ebBackRight.streak}`);
    assert.equal(ebBackRight.lastAt, ebFirstRight.lastAt, "更正自评回对后 lastAt 应精确恢复为原作答时间");
    assert.equal(ebBackRight.dueAt, ebFirstRight.dueAt, "更正自评回对后 dueAt 应精确恢复为原到期时间");
    // 设为需要复习，以便在后续到期队列中检验盲答旧草稿提示
    await page.getByRole("button", { name: "更正本轮自评" }).click();
    await page.waitForSelector(".result.bad");

    await page.goto(`${APP_URL}#/q/cn-1-006`, { waitUntil: "networkidle" });
    await page.waitForSelector(".question-card[data-qid='cn-1-006']");
    assert((await page.locator(".qhead").innerText()).includes("争议"), "cn-1-006 未显示争议标记");
    await page.click("#revealBtn");
    await page.waitForSelector(".result.neutral");
    // 顺手收藏 cn-1-006（争议题）用于后续收藏队列分母校验
    await page.locator(".favorite-toggle").click();
    console.log("PASS 6: corrected self-rating, reversible Ebbinghaus toggle & disputed non-scoring semantics");

    // 7. 盲答防剧透队列：独立 AI 上下文不剧透历史、刷新/切回同步遮蔽、R 重做重遮蔽、旧草稿防覆盖（强断言，无跳过）
    await page.goto(`${APP_URL}#/queue?mode=due&fresh=1`, { waitUntil: "networkidle" });
    await page.waitForSelector(".question-card");
    assert(!page.url().includes("fresh=1") && page.url().includes("run="), `队列未消费 fresh=1 或未写入 run 快照: ${page.url()}`);
    const firstQid = await page.locator(".question-card").getAttribute("data-qid");
    assert.equal(firstQid, "cn-1-001", `到期队列首题应确定为 cn-1-001，实际=${firstQid}`);
    assert((await page.locator(".question-card").innerText()).includes("盲答防剧透中"), "到期复习未启用盲答防剧透");
    assert((await page.locator(".ai-blind-banner").innerText()).includes("已隐藏本题"), "盲答模式下右侧 AI 历史对话未隐藏防剧透");

    // 7a. 盲答期间新提问：拦截 AI 请求校验独立上下文（不含历史答案），且历史横幅不被展开！
    let blindAiPayload = null;
    await page.route("**/api/ai/chat/completions", async (route) => {
      blindAiPayload = JSON.parse(route.request().postData() || "{}");
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          choices: [{ message: { content: "提示：回忆 OSI 七层与分组交换基本定义。\n\n### 核心知识点\n- 存储转发不需要独占链路" } }],
        }),
      });
    });
    await page.fill(".ai-input", "只给我概念提示，别剧透答案");
    await page.locator(".ai-composer button[type='submit']").click();
    await page.waitForSelector(".ai-msg.is-assistant:not(:has(.ai-streaming))");
    assert(blindAiPayload && Array.isArray(blindAiPayload.messages), "未拦截到盲答 AI 请求");
    assert.equal(blindAiPayload.messages.length, 2, `盲答新提问不应带入历史对话，实际 messages.length=${blindAiPayload.messages.length}`);
    assert(blindAiPayload.messages[0].content.includes("盲答防剧透"), "盲答 AI system prompt 缺少防剧透指令");
    assert(await page.locator(".ai-blind-banner").isVisible(), "盲答期间新提问后历史 AI 横幅被意外展开！");
    await page.unroute("**/api/ai/chat/completions");
    await page.screenshot({ path: path.join(SHOT_DIR, "06-due-blind-1440.png"), fullPage: false });

    // 7b. 先手动展开一次收藏知识点，再提交答对第一题 -> 历史 AI 解锁
    await page.locator(".blind-notes-reveal-btn").click();
    await page.waitForSelector(".saved-notes .saved-note-item");
    await page.locator(".opt[data-pick='B']").click();
    await page.locator("#submitBtn").click();
    await page.waitForSelector(".result.ok");
    assert.equal(await page.locator(".ai-blind-banner").count(), 0, "提交答案后右栏 AI 历史对话未自动解锁");

    // 7c. 按 R 重做本题 -> 右栏 AI 与收藏知识点均须重新遮蔽；再点击「👁 看上次结果」-> 题卡与 AI 同步解锁且退出重做状态
    await page.keyboard.press("r");
    await page.waitForSelector(".ai-blind-banner");
    await page.waitForSelector(".blind-notes-reveal-btn");
    await page.getByRole("button", { name: "👁 看上次结果" }).click();
    await page.waitForSelector(".result.ok");
    assert.equal(await page.locator(".ai-blind-banner").count(), 0, "按 R 后再点看上次结果，AI 未同步解锁");
    assert.equal(await page.locator("#submitBtn").count(), 0, "按 R 后再点看上次结果，题卡仍停留在可提交重做状态（与 AI 分裂）");
    assert(await page.locator(".opt[data-pick='B']").isDisabled(), "看上次结果后选项未锁定");

    // 再按一次 R 并重新提交确认正常走完
    await page.keyboard.press("r");
    await page.waitForSelector(".ai-blind-banner");
    await page.locator(".opt[data-pick='B']").click();
    await page.locator("#submitBtn").click();
    await page.waitForSelector(".result.ok");

    const urlBeforeReload = page.url();
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(page.url(), urlBeforeReload, "盲答队列刷新后 URL 快照丢失");
    const summaryAfter = await page.locator(".practice-summary").innerText();
    assert(summaryAfter.includes("已答 1/2"), `刷新后本轮快照进度异常: ${summaryAfter}`);
    assert(await page.locator(".ai-blind-banner").isVisible(), "盲答队列刷新后右栏 AI 未与题卡同步遮蔽");

    // 7d. 翻到第二题 cn-3-015 验证盲答旧草稿防覆盖提示
    await page.locator(".pager-bar button", { hasText: "下一题" }).first().click();
    await page.waitForSelector(".question-card[data-qid='cn-3-015']");
    const cardTxt = await page.locator(".question-card").innerText();
    assert(cardTxt.includes("已有历史草稿，新输入将覆盖原草稿"), "盲答存在旧草稿时缺少防覆盖提示");
    assert.equal(await page.locator("#draft-cn-3-015").inputValue(), "", "盲答时不应直接明文填入旧草稿造成剧透");
    console.log("PASS 7: blind AI isolated prompt, reload/redo masking sync, frozen snapshot & draft overwrite warning");

    // 8. 争议题收藏夹队列进度分母排除 + 后续 sessionStorage 写入失败后内存回退 + 损坏/失效快照保护 + 空队列消费 fresh=1
    // 当前已收藏 cn-1-001（存知识点时自动收藏）和 cn-1-006（争议题）
    await page.goto(`${APP_URL}#/queue?mode=favorites&fresh=1`, { waitUntil: "networkidle" });
    await page.waitForSelector(".question-card");
    const favQueueUrl = page.url();
    const favSummary0 = await page.locator(".practice-summary").innerText();
    assert(favSummary0.includes("已答 0/1") && favSummary0.includes("另有 1 题争议不计分"), `收藏队列分母未排除争议题: ${favSummary0}`);

    // 8a. 模拟已有快照后的 sessionStorage 配额满写入失败，验证离开并按原 run 返回时仍恢复内存最新进度（不被旧 storage 覆盖）
    await page.evaluate(() => {
      const orig = Storage.prototype.setItem;
      window.__origSetItem = orig;
      Storage.prototype.setItem = function (k, v) {
        if (this === sessionStorage && String(k).includes("queue-snapshots")) {
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
        return orig.call(this, k, v);
      };
    });
    await page.locator(".opt[data-pick='B']").click();
    await page.locator("#submitBtn").click();
    await page.waitForSelector(".result.ok");
    const favSummary1 = await page.locator(".practice-summary").innerText();
    assert(favSummary1.includes("已答 1/1"), `答完可计分题后收藏队列未达到 1/1: ${favSummary1}`);
    await page.evaluate(() => {
      if (window.__origSetItem) {
        Storage.prototype.setItem = window.__origSetItem;
        delete window.__origSetItem;
      }
    });
    // 同页导航到首页再回到原 run URL，必须继续保持 1/1 而不是回退到 sessionStorage 中的旧 0/1
    await page.goto(`${APP_URL}#/`, { waitUntil: "networkidle" });
    await page.waitForSelector(".home-hero");
    await page.goto(favQueueUrl, { waitUntil: "networkidle" });
    await page.waitForSelector(".question-card");
    const favSummaryReturn = await page.locator(".practice-summary").innerText();
    assert(favSummaryReturn.includes("已答 1/1"), `storage 写入失败后返回原 run 回退到了旧进度: ${favSummaryReturn}`);

    // 8b. 指定不存在的 run 快照 -> 禁止静默重建，必须展示失效提示卡且保留筛选参数 ch=1
    await page.goto(`${APP_URL}#/queue?mode=wrong&ch=1&run=expired_slot_999&i=0`, { waitUntil: "networkidle" });
    await page.waitForSelector(".queue-expired-card");
    const rebuildHref = await page.locator(".queue-expired-card a.btn.primary").getAttribute("href");
    assert(rebuildHref.includes("mode=wrong") && rebuildHref.includes("ch=1") && rebuildHref.includes("fresh=1"), `快照失效重建按钮丢失筛选参数: ${rebuildHref}`);

    // 8c. 身份错配或缺少 blind 布尔的损坏快照 -> 必须统一进入失效提示卡
    await page.evaluate(() => {
      const k = "cn-exercises-test:queue-snapshots:v1";
      const all = JSON.parse(sessionStorage.getItem(k) || "{}");
      all.corrupt_slot_1 = { run: "other_run", mode: "due", title: "坏快照", ids: ["cn-1-001"], answered: {}, correct: {}, updatedAt: Date.now() };
      sessionStorage.setItem(k, JSON.stringify(all));
    });
    await page.goto(`${APP_URL}#/queue?mode=due&run=corrupt_slot_1&i=0`, { waitUntil: "networkidle" });
    await page.waitForSelector(".queue-expired-card");

    // 8d. 空队列（第 7 章暂无错题）必须消费 fresh=1
    await page.goto(`${APP_URL}#/queue?mode=wrong&ch=7&fresh=1`, { waitUntil: "networkidle" });
    await page.waitForSelector(".empty");
    assert(!page.url().includes("fresh=1"), `空队列未消费 fresh=1: ${page.url()}`);
    console.log("PASS 8: disputed denominator, storage-failure memory fallback, corrupt/expired snapshot guard & empty queue fresh=1");

    // 9. 全库搜索页二次搜索、章节筛选与启动结果队列（验证不因旧 signal 中止导致控件失效）
    await page.goto(`${APP_URL}#/search?q=TCP`, { waitUntil: "networkidle" });
    await page.waitForSelector(".filters input[type='search']");
    await page.fill(".filters input[type='search']", "CRC");
    await page.locator(".filters button.btn.primary", { hasText: "搜索" }).click();
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent.includes("搜索：CRC"));
    await page.selectOption(".filters select.select", "3");
    await page.waitForFunction(() => location.hash.includes("ch=3"));
    const searchQueueBtn = page.locator(".filters button", { hasText: "连刷这" });
    assert(await searchQueueBtn.isVisible(), "二次搜索+切换章节后连刷按钮不可见");
    await searchQueueBtn.click();
    await page.waitForSelector(".question-card");
    assert(page.url().includes("#/queue?mode=custom"), `搜索页连刷未正常进入自定义队列: ${page.url()}`);
    console.log("PASS 9: #/search secondary search, chapter filter & queue launch");

    // 10. Ctrl+K 全局命令面板联合检索（题库 + 实时本地 Obsidian 笔记）
    await page.keyboard.press("Control+k");
    await page.waitForSelector("#cmdPaletteBackdrop:not([hidden])");
    await page.fill(".cmd-input", "拥塞");
    await page.waitForFunction(
      () => [...document.querySelectorAll("#cmdResults .cmd-group-label")].some((n) => n.textContent.includes("本地 Obsidian 笔记")),
      { timeout: 6000 }
    );
    await page.screenshot({ path: path.join(SHOT_DIR, "07-command-palette-1440.png"), fullPage: false });
    await page.keyboard.press("Escape");
    await page.waitForSelector("#cmdPaletteBackdrop", { state: "hidden" });
    console.log("PASS 10: Ctrl+K global command palette");

    // 11. 模拟考试：未超时旧卷 + 已超时旧卷覆盖全部 4 种预设冲突确认 + 交卷与成绩分析
    await page.goto(`${APP_URL}#/exam?ch=1&preset=chapter`, { waitUntil: "networkidle" });
    await page.waitForSelector(".exam-card");
    await page.locator(".exam-card .opt").first().click();
    await page.keyboard.press("m");
    await page.waitForSelector(".exam-flag-btn.is-flagged");

    // 未超时旧卷进入全部 4 个预设均必须弹出冲突确认卡
    for (const presetUrl of [
      `${APP_URL}#/exam?preset=mock40`,
      `${APP_URL}#/exam?preset=daily`,
      `${APP_URL}#/exam?ch=2&preset=chapter`,
      `${APP_URL}#/exam?preset=wrong`,
    ]) {
      await page.goto(presetUrl, { waitUntil: "networkidle" });
      await page.waitForSelector(".exam-conflict-card");
    }

    // 改为已超时旧卷，验证进入 mock40 仍弹冲突卡并标注超时
    await page.evaluate(() => {
      const a = JSON.parse(sessionStorage.getItem("cn-exercises-test:exam-active"));
      a.deadline = Date.now() - 10000;
      sessionStorage.setItem("cn-exercises-test:exam-active", JSON.stringify(a));
    });
    await page.goto(`${APP_URL}#/exam?preset=mock40`, { waitUntil: "networkidle" });
    await page.waitForSelector(".exam-conflict-card");
    assert((await page.locator(".exam-conflict-card").innerText()).includes("超时"), "超时旧卷未在冲突卡中标明");
    await page.getByRole("button", { name: "继续未完成试卷" }).click();
    await page.waitForSelector(".exam-card");
    page.once("dialog", (dlg) => dlg.accept());
    await page.getByRole("button", { name: "交卷" }).click();
    await page.waitForSelector(".exam-result-hero");
    await page.locator(".qlist button.qitem").first().click();
    await page.waitForSelector(".exam-inline-detail");
    console.log("PASS 11: mock exam active & expired conflict protection across all 4 presets & inline review");

    // 12. 冲刺路线图（#/plan）与学习统计（#/stats）+ 深色模式验收
    await page.goto(`${APP_URL}#/plan`, { waitUntil: "networkidle" });
    await page.waitForSelector(".plan-kpi-grid");
    assert.equal(await page.locator(".plan-chapter-item").count(), 7, "路线图应展示 7 章");
    await checkNoOverflow(page, "plan-light-1440");
    await page.screenshot({ path: path.join(SHOT_DIR, "08-plan-light-1440.png"), fullPage: false });

    await page.click("#themeToggle"); // light
    await page.click("#themeToggle"); // dark
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await page.goto(`${APP_URL}#/stats`, { waitUntil: "networkidle" });
    await page.waitForSelector(".heatmap .heat-cell");
    const heatCells = await page.locator(".heatmap .heat-cell").count();
    assert(heatCells >= 162 && heatCells <= 168, `24 周热力图格子数异常: ${heatCells}`);
    await page.locator(".heatmap .heat-cell[data-today='true']").hover();
    await page.waitForSelector(".heatmap-tooltip:not([hidden])");
    await checkNoOverflow(page, "stats-dark-1440");
    await page.screenshot({ path: path.join(SHOT_DIR, "09-stats-dark-1440.png"), fullPage: false });

    await page.goto(`${APP_URL}#/`, { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(SHOT_DIR, "10-home-dark-1440.png"), fullPage: false });
    console.log(`PASS 12: sprint plan, dark theme & stats 24-week heatmap (${heatCells} cells)`);

    // 13. 收藏夹知识点墙与设置页（验证 ?test 禁用同步状态与正式数据未受损）
    await page.goto(`${APP_URL}#/favorites`, { waitUntil: "networkidle" });
    await page.waitForSelector(".fav-notes .fav-note-item");
    await page.getByRole("button", { name: "知识点笔记墙" }).click();
    await page.waitForSelector(".notes-wall-card");

    await page.goto(`${APP_URL}#/settings`, { waitUntil: "networkidle" });
    await page.waitForSelector("#settingsSyncStatus");
    const settingsTxt = await page.locator("main").innerText();
    assert(settingsTxt.includes("已实时直连本机 Obsidian"), "设置页未展示本地 Obsidian 直连状态");
    assert(settingsTxt.includes("测试模式"), "设置页未提示 ?test 测试模式隔离状态");
    const prodIntact = await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem("cn-exercises-20261023-v1") || "{}");
      return Object.keys(p.records || {}).length === 0 && p.studied?.["1"] === true;
    });
    assert(prodIntact, "?test 测试操作污染了正式存储键 cn-exercises-20261023-v1");
    assert.equal(githubCallsInTest.length, 0, "全流程中 ?test 仍触发了 GitHub 同步请求");
    console.log("PASS 13: favorites knowledge wall, settings & verified prod data untouched");

    // 14. 移动端 390x844 窄屏验收（浅色模式）
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#themeToggle"); // auto
    await page.click("#themeToggle"); // light
    await page.goto(`${APP_URL}#/`, { waitUntil: "networkidle" });
    await page.waitForTimeout(300); // 等待视口缩窄后侧栏抽屉完全收起
    await checkNoOverflow(page, "home-mobile-390");
    await page.screenshot({ path: path.join(SHOT_DIR, "11-home-mobile-390.png"), fullPage: false });

    await page.goto(`${APP_URL}#/q/cn-1-001`, { waitUntil: "networkidle" });
    await page.click("#tocToggle");
    await page.waitForSelector("body.toc-open");
    await page.locator(".rail-tab[data-rail-tab='notes']").click();
    await page.waitForFunction(
      () => {
        const el = document.querySelector(".notes-pane-body");
        return Boolean(el && !el.textContent.includes("正在读取") && el.querySelector(".md-heading, .md-callout, ul, p"));
      },
      { timeout: 6000 }
    );
    await page.waitForTimeout(260);
    await checkNoOverflow(page, "practice-mobile-notes-drawer-390");
    await page.screenshot({ path: path.join(SHOT_DIR, "12-mobile-notes-drawer-390.png"), fullPage: false });

    await page.goto(`${APP_URL}#/stats`, { waitUntil: "networkidle" });
    await checkNoOverflow(page, "stats-mobile-390");
    await page.screenshot({ path: path.join(SHOT_DIR, "13-mobile-stats-390.png"), fullPage: false });
    console.log("PASS 14: mobile 390px layout, right drawer tabs & zero horizontal overflow");

    assert.equal(errors.length, 0, `页面存在控制台/运行时错误:\n${errors.join("\n")}`);
    assert.equal(failedRequests.length, 0, `存在 4xx/5xx 网络请求:\n${failedRequests.join("\n")}`);
    assert.equal(abortedRequests.length, 0, `存在网络层请求失败:\n${abortedRequests.join("\n")}`);
    console.log("ALL 15 CN E2E BROWSER CHECKS PASSED (0 errors, 0 failed responses, 0 request failures)");
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
