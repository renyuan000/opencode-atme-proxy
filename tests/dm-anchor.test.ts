import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DmAnchorStore } from "../src/core/dm-anchor.js";

test("persists and reloads the owner DM anchor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-dm-anchor-"));
  try {
    const file = join(dir, "owner-dm-anchor.json");
    const store = new DmAnchorStore(file);
    store.set({
      ownerId: "owner",
      dmChatId: "dm",
      botMessageId: "bot-message",
      taskId: "task_1",
      groupChatId: "group",
      groupName: "产品-流分装置",
      text: "上一轮 110 分析",
      updatedAt: Date.now(),
    });
    await store.flush();
    const loaded = new DmAnchorStore(file);
    await loaded.load();
    assert.equal(loaded.get("owner")?.taskId, "task_1");
    assert.equal(loaded.get("owner")?.groupName, "产品-流分装置");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
