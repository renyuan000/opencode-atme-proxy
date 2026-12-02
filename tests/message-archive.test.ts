import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MessageArchive } from "../src/core/message-archive.js";

const logger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return logger;
  },
};

function message(
  id: string,
  text: string,
  at: number,
  extra: Record<string, unknown> = {},
): any {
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
    ...extra,
  };
}

test("archives messages, attachments, reply and thread relations", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-message-archive-"));
  try {
    const archive = new MessageArchive(join(dir, "messages.db"), logger as never);
    archive.append(
      message("m1", "@程燕 看下", 100, {
        mentions: [{ platform: "feishu", id: "ou_cheng" }],
        attachments: [{ kind: "image", key: "img1", name: "a.png", mime: "image/png" }],
      }),
      ["ou_cheng"],
    );
    archive.append(message("m2", "好的", 200, { replyToMessageId: "m1", threadId: "t1" }));
    assert.equal(archive.recent("chat", 10).length, 2);
    const found = archive.find("chat", ["m1"]);
    assert.equal(found[0]?.attachments[0]?.key, "img1");
    assert.deepEqual(found[0]?.addressedTo, ["ou_cheng"]);
    const chain = archive.replyChain("chat", "m2");
    assert.deepEqual(chain.map((item) => item.messageId), ["m1", "m2"]);
    assert.equal(archive.thread("chat", "t1")[0]?.messageId, "m2");
    archive.markRecalled("chat", "m1");
    const recalled = archive.find("chat", ["m1"])[0];
    assert.equal(recalled?.text, "[已撤回]");
    assert.deepEqual(recalled?.attachments, []);
    archive.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("archiving is idempotent by chat and message id", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-message-archive-idem-"));
  try {
    const archive = new MessageArchive(join(dir, "messages.db"), logger as never);
    archive.append(message("m1", "first", 100));
    archive.append(message("m1", "second", 100));
    const rows = archive.recent("chat", 10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.text, "first");
    archive.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
