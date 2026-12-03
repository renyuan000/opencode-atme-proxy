import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MessageArchive, QuarterMessageArchive } from "../src/core/message-archive.js";

const logger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return logger;
  },
};

function message(id: string, text: string, at: number): any {
  return {
    platform: "feishu",
    messageId: id,
    chat: { id: "chat", kind: "group" },
    sender: { platform: "feishu", id: "u1", displayName: "杨丰印" },
    senderType: "user",
    text,
    mentions: [],
    createdAt: at,
    rawType: "text",
  };
}

test("migrates a legacy single-file archive once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-quarter-legacy-"));
  try {
    const legacyPath = join(dir, "cache", "messages.db");
    const legacy = new MessageArchive(legacyPath, logger as never);
    legacy.append(message("m1", "legacy", Date.UTC(2026, 1, 1)));
    legacy.close();
    const archive = new QuarterMessageArchive(
      join(dir, "messages"),
      "chat",
      logger as never,
      legacyPath,
    );
    assert.equal(archive.find("chat", ["m1"])[0]?.text, "legacy");
    assert.deepEqual(
      (await readdir(join(dir, "messages", "2026"))).filter((file) => file.endsWith(".db")),
      ["q1.db"],
    );
    archive.close();
    const reopened = new QuarterMessageArchive(
      join(dir, "messages"),
      "chat",
      logger as never,
      legacyPath,
    );
    assert.equal(reopened.recent("chat", 10).length, 1);
    reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("routes messages into lowercase year/quarter databases", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-quarter-archive-"));
  try {
    const archive = new QuarterMessageArchive(join(dir, "messages"), "chat", logger as never);
    const q1 = Date.UTC(2026, 1, 1);
    const q2 = Date.UTC(2026, 4, 1);
    archive.append(message("m1", "q1", q1));
    archive.append(message("m2", "q2", q2));
    assert.deepEqual(
      (await readdir(join(dir, "messages", "2026"))).filter((file) => file.endsWith(".db")).sort(),
      ["q1.db", "q2.db"],
    );
    assert.deepEqual(archive.recent("chat", 10).map((item) => item.messageId), ["m1", "m2"]);
    assert.equal(archive.find("chat", ["m1"])[0]?.text, "q1");
    assert.deepEqual(archive.replyChain("chat", "m2").map((item) => item.messageId), ["m2"]);
    archive.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
