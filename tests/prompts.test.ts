import assert from "node:assert/strict";
import test from "node:test";
import { buildAnalysisPrompt } from "../src/core/prompts.js";

test("ownerDirect analysis allows skill-based sshpass read-only diagnosis", () => {
  const prompt = buildAnalysisPrompt({
    task: {
      ownerDirect: true,
      title: "分析 110 流量问题",
      excerpt: "用 sshpass 上 110 排查",
      requester: { platform: "feishu", id: "owner" },
      messageIds: ["m1"],
    } as never,
    repositoryIds: [],
    directory: "/tmp",
    context: {
      sourceMessages: [],
      recentContext: [],
      pinned: [],
      memory: [],
      openTasks: [],
      summary: "",
    },
  });
  assert.match(prompt, /sshpass -f/);
  assert.doesNotMatch(prompt, /绝对不要执行/);
});
