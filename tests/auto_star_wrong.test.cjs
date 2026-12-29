const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const CNState = require("../app/state.js");
const questions = require("../data/questions.json");
const known = new Map(questions.map((question) => [question.id, question]));
const autoQuestion = questions.find((question) => question.grading === "auto");
const selfQuestion = questions.find((question) => question.grading === "self");

function createStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(String(key)) ? values.get(String(key)) : null;
    },
    setItem(key, value) {
      values.set(String(key), String(value));
    },
    removeItem(key) {
      values.delete(String(key));
    },
    clear() {
      values.clear();
    },
  };
}

function loadModule(context, relativePath, imports = {}) {
  const filePath = path.join(__dirname, "..", relativePath);
  let source = fs.readFileSync(filePath, "utf8");
  const exported = [...source.matchAll(/export (?:async )?function\s+([A-Za-z0-9_$]+)/g)].map((match) => match[1]);
  source = source.replace(/export (async )?function\s+/g, "$1function ");
  if (relativePath === "app/js/store.js") {
    source = source.replace(
      /import \{([^}]+)\} from "\.\/settings\.js";/,
      (_, names) => `const {${names}} = __imports.settings;`,
    );
  }
  context.__imports = imports;
  return vm.runInContext(
    `(() => { ${source}\n return {${exported.join(",")}}; })()`,
    context,
    { filename: filePath },
  );
}

function createHarness(settingsPatch = {}) {
  const localStorage = createStorage();
  const sessionStorage = createStorage();
  const context = vm.createContext({
    console,
    Date,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Map,
    Set,
    RegExp,
    URL,
    Event,
    CustomEvent,
    structuredClone,
    setTimeout,
    clearTimeout,
    location: { href: "http://localhost/?test", hostname: "localhost" },
    localStorage,
    sessionStorage,
  });
  context.window = {
    CNState,
    dispatchEvent() {
      return true;
    },
  };
  const settings = loadModule(context, "app/js/settings.js");
  settings.loadSettings();
  if (Object.keys(settingsPatch).length) settings.saveSettings(settingsPatch);
  const store = loadModule(context, "app/js/store.js", { settings });
  store.initStore({ byId: known }, () => {});
  return { context, settings, store, localStorage };
}

function wrongAnswer(question) {
  return question.answer === "A" ? "B" : "A";
}

test("autoStarWrong defaults to enabled", () => {
  const { settings } = createHarness();
  assert.equal(settings.getSettings().autoStarWrong, true);
  assert.equal(settings.getPrefs().autoStarWrong, true);
});

test("wrong automatic answer is starred and stamped for sync", () => {
  const { store, localStorage } = createHarness();
  const result = store.recordAnswer(autoQuestion, wrongAnswer(autoQuestion), false);
  const state = store.getState();

  assert.equal(result.autoStarred, true);
  assert.equal(state.stars[autoQuestion.id], true);
  assert.equal(typeof state.clocks[`stars/${autoQuestion.id}`], "string");
  assert.equal("autoStarred" in state.records[autoQuestion.id][0], false);
  const persisted = JSON.parse(localStorage.getItem("cn-exercises-test-v1"));
  assert.equal(persisted.stars[autoQuestion.id], true);
  assert.doesNotThrow(() => CNState.validateState(persisted, known));
});

test("correct automatic answer stays unstarred", () => {
  const { store } = createHarness();
  const result = store.recordAnswer(autoQuestion, autoQuestion.answer, true);
  assert.equal(result.autoStarred, false);
  assert.equal(store.isStarred(autoQuestion.id), false);
});

test("turning off autoStarWrong keeps a wrong answer unstarred", () => {
  const { store } = createHarness({ autoStarWrong: false });
  const result = store.recordAnswer(autoQuestion, wrongAnswer(autoQuestion), false);
  assert.equal(result.autoStarred, false);
  assert.equal(store.isStarred(autoQuestion.id), false);
});

test("manual unstar is preserved when a later answer is correct", () => {
  const { store } = createHarness();
  store.recordAnswer(autoQuestion, wrongAnswer(autoQuestion), false);
  store.toggleStar(autoQuestion.id, false);
  store.recordAnswer(autoQuestion, autoQuestion.answer, true);
  assert.equal(store.isStarred(autoQuestion.id), false);
});

test("self-rating changed to self-wrong is starred", () => {
  const { store } = createHarness();
  store.recordAnswer(selfQuestion, "self-right", true);
  const result = store.toggleSelfRating(selfQuestion);
  const state = store.getState();

  assert.equal(result.autoStarred, true);
  assert.equal(result.answer, "self-wrong");
  assert.equal(result.correct, false);
  assert.equal(state.stars[selfQuestion.id], true);
  assert.doesNotThrow(() => CNState.validateState(state, known));
});

test("manual unstar is preserved when a later automatic answer is wrong again", () => {
  const { store } = createHarness();
  store.recordAnswer(autoQuestion, wrongAnswer(autoQuestion), false);
  assert.equal(store.isStarred(autoQuestion.id), true);
  store.toggleStar(autoQuestion.id, false);
  assert.equal(store.isStarred(autoQuestion.id), false);

  const retry = store.recordAnswer(autoQuestion, wrongAnswer(autoQuestion), false);
  assert.equal(retry.autoStarred, false);
  assert.equal(store.isStarred(autoQuestion.id), false);
  assert.equal(store.getState().stars[autoQuestion.id], false);
  assert.doesNotThrow(() => CNState.validateState(store.getState(), known));
});

test("manual unstar is preserved when self-rating toggles back to self-wrong", () => {
  const { store } = createHarness();
  store.recordAnswer(selfQuestion, "self-wrong", false);
  assert.equal(store.isStarred(selfQuestion.id), true);
  store.toggleStar(selfQuestion.id, false);
  assert.equal(store.isStarred(selfQuestion.id), false);

  store.toggleSelfRating(selfQuestion); // -> self-right
  const retry = store.toggleSelfRating(selfQuestion); // -> self-wrong
  assert.equal(retry.answer, "self-wrong");
  assert.equal(retry.autoStarred, false);
  assert.equal(store.isStarred(selfQuestion.id), false);
  assert.equal(store.getState().stars[selfQuestion.id], false);
});
