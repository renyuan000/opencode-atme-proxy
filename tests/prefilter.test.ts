import assert from "node:assert/strict";
import test from "node:test";
import { prefilterMessage } from "../src/core/prefilter.js";
import type { IncomingMessage } from "../src/core/types.js";

function message(id: string, text: string, mentions: string[] = []): IncomingMessage {
  return {
    platform: "feishu",
    messageId: id,
    chat: { id: "chat", kind: "group" },
    sender: { platform: "feishu", id: "u1" },
    senderType: "user",
    text,
    mentions: mentions.map((mention) => ({ platform: "feishu", id: mention })),
    createdAt: Date.now(),
    rawType: "text",
  };
}

const context = {
  ownerId: "owner",
  botId: "bot",
  ownerKeywords: ["foo-api", "foo-worker"],
  coreProjects: ["/src/foo-service.git"],
  ownerDirection: "负责 foo-service",
};

test("core project terms are the only local core signal", () => {
  const result = prefilterMessage(message("m1", "foo-service 接口报错"), context);
  assert.ok(result.coreHits.includes("foo-service"));
  assert.ok(result.score > 0);
  assert.equal(result.strongExternal, false);
});

test("owner keywords are included as core signals", () => {
  const result = prefilterMessage(message("m2", "foo-api 返回空"), context);
  assert.ok(result.coreHits.includes("foo-api"));
  assert.ok(result.score > 0);
});

test("mentioning another member without a core term scores negative", () => {
  const result = prefilterMessage(message("m3", "bar-ui 页面好了", ["other"]), context);
  assert.equal(result.addressedToOther, true);
  assert.ok(result.score < 0);
  assert.equal(result.strongExternal, false);
});

test("no project terms produces no local core hit", () => {
  const result = prefilterMessage(message("m4", "今天讨论一下"), context);
  assert.deepEqual(result.coreHits, []);
  assert.equal(result.score, 0);
});
