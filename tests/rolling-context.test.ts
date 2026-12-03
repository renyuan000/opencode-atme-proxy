import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { RollingContextStore } from "../src/core/rolling-context.js";

test("stores and reloads rolling context", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-rolling-context-"));
  try {
    const file = join(dir, "rolling-context.json");
    const store = new RollingContextStore(file, "chat");
    await store.set({
      version: 1,
      chatId: "chat",
      summary: "最近在处理弱口令扫描。",
      decisions: ["先完成链路"],
      openItems: ["等待回执"],
      coversFrom: 100,
      coversTo: 200,
      sourceMessageIds: ["m1", "m2"],
      updatedAt: 300,
    });
    const reopened = new RollingContextStore(file, "chat");
    await reopened.load();
    assert.equal(reopened.get()?.summary, "最近在处理弱口令扫描。");
    assert.deepEqual(reopened.get()?.decisions, ["先完成链路"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("invalidates rolling summary when a source message is removed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-rolling-invalidate-"));
  try {
    const store = new RollingContextStore(join(dir, "rolling-context.json"), "chat");
    await store.set({
      version: 1,
      chatId: "chat",
      summary: "依赖 m1 的摘要",
      decisions: ["d1"],
      openItems: ["o1"],
      coversFrom: 100,
      coversTo: 200,
      sourceMessageIds: ["m1", "m2"],
      updatedAt: 300,
    });
    assert.equal(await store.invalidateSource("m1"), true);
    assert.equal(store.get()?.summary, "");
    assert.deepEqual(store.get()?.decisions, []);
    assert.deepEqual(store.get()?.sourceMessageIds, ["m2"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
