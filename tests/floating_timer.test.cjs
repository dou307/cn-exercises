const test = require("node:test");
const assert = require("node:assert/strict");
const timer = require("../app/js/floating-timer.js");

function base(overrides = {}) {
  return {
    version: 2,
    updatedAt: 100,
    revision: 1,
    source: "hub",
    mode: "task",
    preset: 25,
    totalSeconds: 1500,
    seconds: 1500,
    running: false,
    taskId: "task-a",
    taskTitle: "计算机网络",
    taskMinutes: 25,
    subject: "cn",
    logDate: "2026-12-29",
    todayFocusMinutes: 10,
    dayTasks: [{ id: "task-a", title: "计算机网络", minutes: 25 }],
    focusEvents: [],
    taskCompletions: [],
    ...overrides,
  };
}

test("formatClock handles minute and hour clocks", () => {
  assert.equal(timer.formatClock(0), "00:00");
  assert.equal(timer.formatClock(65), "01:05");
  assert.equal(timer.formatClock(3661), "1:01:01");
});

test("clampPosition keeps a panel inside all viewport boundaries", () => {
  assert.deepEqual(
    timer.clampPosition({ x: -80, y: -20 }, { width: 390, height: 844 }, { width: 308, height: 350 }),
    { x: 8, y: 8 },
  );
  assert.deepEqual(
    timer.clampPosition({ x: 9999, y: 9999 }, { width: 390, height: 844 }, { width: 308, height: 350 }),
    { x: 74, y: 486 },
  );
});

test("mergeSnapshots uses LWW for timer fields while retaining hub tasks", () => {
  const local = base({
    updatedAt: 200,
    revision: 3,
    seconds: 1200,
    dayTasks: [{ id: "task-a", title: "主站任务", minutes: 25 }],
    focusEvents: [{ id: "focus:old", subject: "os", date: "2026-12-29", minutes: 5, at: 200 }],
  });
  const remote = base({
    source: "cn",
    updatedAt: 300,
    revision: 1,
    seconds: 600,
    dayTasks: [],
    focusEvents: [
      { id: "focus:old", subject: "os", date: "2026-12-29", minutes: 5, at: 200 },
      { id: "focus:new", subject: "cn", date: "2026-12-29", minutes: 8, at: 300 },
    ],
    taskCompletions: [{ id: "completion:a", taskId: "task-a", completed: true, at: 300 }],
  });
  const merged = timer.mergeSnapshots(local, remote);
  assert.equal(merged.seconds, 600);
  assert.equal(merged.dayTasks[0].id, "task-a");
  assert.equal(merged.dayTasks[0].title, "主站任务");
  assert.equal(merged.focusEvents.length, 2);
  assert.equal(merged.taskCompletions.length, 1);
  assert.equal(merged.todayFocusMinutes, 10);
});

test("shanghaiToday resolves Asia/Shanghai calendar date across UTC midnight", () => {
  assert.equal(timer.shanghaiToday(new Date("2026-12-29T15:59:59Z")), "2026-12-29");
  assert.equal(timer.shanghaiToday(new Date("2026-12-29T16:00:01Z")), "2026-12-30");
  assert.equal(timer.shanghaiToday(new Date("2026-12-31T16:30:00Z")), "2027-01-01");
});

test("non-browser subsite mount initializes snapshot safely without null reference", () => {
  const ctrl = timer.mount({
    role: "subsite",
    subject: "cn",
    subjectShort: "CN",
    siteName: "CN 练习站",
  });
  const snap = ctrl.getSnapshot();
  assert.equal(snap.version, 2);
  assert.equal(snap.source, "cn");
  assert.equal(snap.running, false);
  ctrl.destroy();
});

test("pause and finish accumulate elapsed focus seconds accurately without double-counting", () => {
  let fakeNow = 1_700_000_000_000;
  const realNow = Date.now;
  Date.now = () => fakeNow;
  const logged = [];
  try {
    const ctrl = timer.mount({
      role: "subsite",
      subject: "cn",
      subjectShort: "CN",
      siteName: "CN 练习站",
      onConsumeEvents: ({ focusEvents }) => logged.push(...focusEvents),
    });
    ctrl.focusTask({
      id: "t-cn-acc",
      title: "累计测试",
      subject: "cn",
      subjectShort: "CN",
      subjectColor: "#2563eb",
      minutes: 25,
    });
    // Run 3m (180s) -> pause
    fakeNow += 180_000;
    ctrl.pause();
    let snap = ctrl.getSnapshot();
    assert.equal(snap.running, false);
    assert.equal(snap.seconds, 1320);
    assert.equal(snap.accumulatedSeconds, 180);
    assert.equal(logged.length, 0);

    // Resume and run another 2m (120s), then finish while running -> exact 5m (not 8m!)
    ctrl.start();
    fakeNow += 120_000;
    ctrl.finish();
    assert.equal(logged.length, 1);
    assert.equal(logged[0].minutes, 5);
    assert.equal(logged[0].date, timer.shanghaiToday());

    // Start a second task, run 4m, pause, then finish while paused -> exact 4m (no double count!)
    ctrl.focusTask({
      id: "t-cn-acc-2",
      title: "暂停后完成测试",
      subject: "cn",
      subjectShort: "CN",
      subjectColor: "#2563eb",
      minutes: 25,
    });
    fakeNow += 240_000;
    ctrl.pause();
    ctrl.finish();
    assert.equal(logged.length, 2);
    assert.equal(logged[1].minutes, 4);
    ctrl.destroy();
  } finally {
    Date.now = realNow;
  }
});

test("adjust(+5m/-5m) via button click banks elapsed seconds while running and prevents double-counting", () => {
  let fakeNow = 1_700_000_000_000;
  const realNow = Date.now;
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    MutationObserver: globalThis.MutationObserver,
    BroadcastChannel: globalThis.BroadcastChannel,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
  };
  const store = new Map();
  let currentShell = null;
  const makeShell = () => {
    const listeners = new Map();
    return {
      style: {},
      classList: { toggle() {} },
      getBoundingClientRect: () => ({ left: 100, top: 100, width: 308, height: 350 }),
      addEventListener(type, fn) { listeners.set(type, fn); },
      dispatchClick(dataset) {
        const fn = listeners.get("click");
        if (fn) fn({ target: { closest: () => ({ dataset }) } });
      },
    };
  };
  const shadow = {
    _html: "",
    set innerHTML(v) { this._html = v; currentShell = makeShell(); },
    get innerHTML() { return this._html; },
    querySelector(sel) { return sel === ".fs-shell" ? currentShell : null; },
    querySelectorAll() { return []; },
  };

  Date.now = () => fakeNow;
  globalThis.innerWidth = 1280;
  globalThis.innerHeight = 800;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.BroadcastChannel = undefined;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
  };
  globalThis.document = {
    title: "CN 练习站",
    visibilityState: "hidden",
    documentElement: { dataset: { theme: "light" }, classList: { contains: () => false } },
    body: { appendChild() {} },
    createElement: () => ({
      id: "",
      style: {},
      setAttribute() {},
      attachShadow: () => shadow,
      remove() {},
    }),
    addEventListener() {},
    removeEventListener() {},
  };

  const logged = [];
  let ctrl = null;
  try {
    ctrl = timer.mount({
      role: "subsite",
      subject: "cn",
      subjectShort: "CN",
      siteName: "CN 练习站",
      onConsumeEvents: ({ focusEvents }) => logged.push(...focusEvents),
    });
    ctrl.focusTask({
      id: "t-cn-adj",
      title: "调整时长累计测试",
      subject: "cn",
      subjectShort: "CN",
      subjectColor: "#2563eb",
      minutes: 25,
    });

    // Run 3m (180s), then click +5m while running
    fakeNow += 180_000;
    currentShell.dispatchClick({ action: "adjust", delta: "5" });
    let snap = ctrl.getSnapshot();
    assert.equal(snap.running, true);
    assert.equal(snap.accumulatedSeconds, 180);
    assert.equal(snap.seconds, 1620);
    assert.equal(snap.totalSeconds, 1800);
    assert.equal(snap.segmentStartMs, fakeNow);
    assert.equal(snap.endAtMs, fakeNow + 1620 * 1000);

    // Run 2m (120s), then click -5m while running -> accumulated=300s, seconds=1200s, total=1500s
    fakeNow += 120_000;
    currentShell.dispatchClick({ action: "adjust", delta: "-5" });
    snap = ctrl.getSnapshot();
    assert.equal(snap.running, true);
    assert.equal(snap.accumulatedSeconds, 300);
    assert.equal(snap.seconds, 1200);
    assert.equal(snap.totalSeconds, 1500);

    // Run 1m (60s), pause -> accumulated=360s, seconds=1140s
    fakeNow += 60_000;
    ctrl.pause();
    snap = ctrl.getSnapshot();
    assert.equal(snap.running, false);
    assert.equal(snap.accumulatedSeconds, 360);
    assert.equal(snap.seconds, 1140);

    // Adjust +5m while paused -> accumulated stays 360s, seconds=1440s, total=1800s
    currentShell.dispatchClick({ action: "adjust", delta: "5" });
    snap = ctrl.getSnapshot();
    assert.equal(snap.running, false);
    assert.equal(snap.accumulatedSeconds, 360);
    assert.equal(snap.seconds, 1440);
    assert.equal(snap.totalSeconds, 1800);

    // Resume 1m (60s) then finish -> exact 3 + 2 + 1 + 1 = 7m (zero double-counting)
    ctrl.start();
    fakeNow += 60_000;
    ctrl.finish();
    assert.equal(logged.length, 1);
    assert.equal(logged[0].minutes, 7);
    assert.equal(logged[0].date, timer.shanghaiToday());
  } finally {
    ctrl?.destroy();
    Date.now = realNow;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});
