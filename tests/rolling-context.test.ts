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
