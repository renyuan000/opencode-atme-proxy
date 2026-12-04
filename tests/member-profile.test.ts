import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MemberProfileStore } from "../src/core/member-profile.js";

const logger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return logger;
  },
};

test("stores one bounded profile per member and renames on display-name change", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-member-profile-"));
  try {
    const store = new MemberProfileStore(dir, "feishu", "chat", logger as never);
    await store.load();
    await store.update(
      {
        userId: "ou_1",
        name: "杨丰印",
        summary: "s".repeat(120),
        profile: "p".repeat(300),
        description: "d".repeat(800),
        tags: Array.from({ length: 20 }, (_, index) => `tag${index}`),
        confidence: 1.5,
      },
      Array.from({ length: 30 }, (_, index) => `m${index}`),
    );
    const [first] = await readdir(dir);
    assert.match(first ?? "", /^杨丰印__ou_1\.json$/);
    const loaded = JSON.parse(await readFile(join(dir, first!), "utf8"));
    assert.equal(loaded.summary.length, 80);
    assert.equal(loaded.profile.length, 200);
    assert.equal(loaded.description.length, 500);
    assert.equal(loaded.tags.length, 12);
    assert.equal(loaded.evidence.length, 20);
    assert.equal(loaded.confidence, 1);

    await store.update({ userId: "ou_1", name: "杨老师" });
    const files = await readdir(dir);
    assert.equal(files.length, 1);
    assert.match(files[0] ?? "", /^杨老师__ou_1\.json$/);
    assert.equal(store.get("ou_1")?.names.includes("杨丰印"), true);
    assert.equal(store.get("ou_1")?.names.includes("杨老师"), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("keeps only the newest profile file for the same member", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-member-profile-dedupe-"));
  try {
    const base = {
      version: 1,
      platform: "feishu",
      chatId: "chat",
      userId: "ou_1",
      names: ["旧名"],
      summary: "旧",
      profile: "旧",
      description: "旧",
      roleHint: "",
      tags: [],
      confidence: 0.5,
      evidence: [],
    };
    await writeFile(
      join(dir, "旧名__ou_1.json"),
      JSON.stringify({ ...base, updatedAt: 1 }),
    );
    await writeFile(
      join(dir, "新名__ou_1.json"),
      JSON.stringify({ ...base, names: ["新名"], summary: "新", updatedAt: 2 }),
    );
    const store = new MemberProfileStore(dir, "feishu", "chat", logger as never);
    await store.load();
    assert.deepEqual(await readdir(dir), ["新名__ou_1.json"]);
    assert.equal(store.get("ou_1")?.summary, "新");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("does not rewrite an unchanged profile", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-member-profile-noop-"));
  try {
    const store = new MemberProfileStore(dir, "feishu", "chat", logger as never);
    await store.load();
    const first = await store.update({
      userId: "ou_1",
      name: "杨丰印",
      summary: "研发负责人",
      profile: "负责研发推进。",
      description: "长期观察。",
    });
    const second = await store.update({
      userId: "ou_1",
      name: "杨丰印",
      summary: "研发负责人",
      profile: "负责研发推进。",
      description: "长期观察。",
    });
    assert.equal(second?.updatedAt, first?.updatedAt);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test("stores aliases separately from observed names", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atme-member-alias-"));
  try {
    const store = new MemberProfileStore(dir, "feishu", "chat", logger as never);
    await store.load();
    await store.observe({ userId: "ou_1", groupName: "杨丰印", aliases: ["杨哥", "丰哥"] }, ["m1"]);
    await store.observe({ userId: "ou_1", aliases: ["杨哥", "丰哥"] }, ["m2"]);
    const profile = store.get("ou_1");
    assert.equal(profile?.groupName, "杨丰印");
    assert.deepEqual(profile?.names, ["杨丰印"]);
    assert.deepEqual(profile?.aliases, ["杨哥", "丰哥"]);
    await store.observe({ userId: "ou_1", groupName: "杨老师" }, ["m3"]);
    assert.equal(store.get("ou_1")?.groupName, "杨老师");
    assert.deepEqual(store.get("ou_1")?.names, ["杨丰印", "杨老师"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
