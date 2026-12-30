"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

function createStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

const settingsUrl = pathToFileURL(path.resolve(__dirname, "../app/js/settings.js")).href;

test("cn-exercises settings defaults examDate to 2027-01-11 and migrates legacy 2027-01-15 once", async () => {
  globalThis.localStorage = createStorage();
  globalThis.sessionStorage = createStorage();
  globalThis.window = { dispatchEvent() {} };

  const mod = await import(`${settingsUrl}?t=${Date.now()}`);

  // 1. Fresh user gets 2027-01-11
  mod.loadSettings();
  assert.equal(mod.getPrefs().examDate, "2027-01-11");

  // 2. Legacy user who had buggy 2027-01-15 persisted gets auto-migrated once
  globalThis.localStorage.setItem(
    mod.storageKey("settings:v1"),
    JSON.stringify({ examDate: "2027-01-15", targetFinishDate: "2027-01-05" }),
  );
  mod.loadSettings();
  assert.equal(mod.getPrefs().examDate, "2027-01-11");
  const persisted = JSON.parse(globalThis.localStorage.getItem(mod.storageKey("settings:v1")));
  assert.equal(persisted.examDate, "2027-01-11");
  assert.equal(persisted.examDateMigratedV2, true);

  // 3. Explicit user override after migration is preserved
  mod.saveSettings({ examDate: "2027-01-15" });
  mod.loadSettings();
  assert.equal(mod.getPrefs().examDate, "2027-01-15");
});
