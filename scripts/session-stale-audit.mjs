#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";

const args = process.argv.slice(2);
const options = {};
for (let index = 0; index < args.length; index += 1) {
  const value = args[index];
  if (!value.startsWith("--")) continue;
  const key = value.slice(2);
  const next = args[index + 1];
  if (next && !next.startsWith("--")) {
    options[key] = next;
    index += 1;
  } else {
    options[key] = true;
  }
}
if (options.help || args.includes("help")) {
  console.log(`用法：
  node scripts/session-stale-audit.mjs [选项]

只读审计 session store 与 task_links/task_runs 引用关系，不删除、不归档。

选项：
  --state-dir <目录>   默认 /root/.local/state/opencode-atme-proxy
  --days <天数>        stale 候选阈值，默认 7
  --json               输出 JSON
`);
  process.exit(0);
}

const stateDir = resolve(String(options["state-dir"] ?? "/root/.local/state/opencode-atme-proxy"));
const staleDays = Math.max(1, Number(options.days ?? 7));
const asJson = Boolean(options.json);

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

async function sessionFiles() {
  const files = [];
  const root = join(stateDir, "sessions.json");
  if (existsSync(root)) files.push({ file: root, group: "_global" });
  const groupsDir = join(stateDir, "groups");
  if (!existsSync(groupsDir)) return files;
  for (const name of await readdir(groupsDir)) {
    const file = join(groupsDir, name, "sessions.json");
    if (existsSync(file)) files.push({ file, group: name });
  }
  return files;
}

async function collectSessions() {
  const records = new Map();
  for (const source of await sessionFiles()) {
    const data = await readJson(source.file);
    for (const [key, record] of Object.entries(data?.sessions ?? {})) {
      if (!record || typeof record.sessionId !== "string") continue;
      const existing = records.get(record.sessionId);
      if (existing) {
        if (!existing.groups.includes(source.group)) existing.groups.push(source.group);
        existing.keys.push(key);
        continue;
      }
      records.set(record.sessionId, {
        sessionId: record.sessionId,
        keys: [key],
        groups: [source.group],
        kind: record.kind ?? key.split(":")[0] ?? "unknown",
        directory: record.directory ?? "",
        updatedAt: Number(record.updatedAt ?? 0),
        createdAt: Number(record.createdAt ?? 0),
        referencedBy: [],
      });
    }
  }
  return records;
}

function collectReferences(records) {
  const groupsDir = join(stateDir, "groups");
  if (!existsSync(groupsDir)) return;
  for (const name of readdirSyncSafe(groupsDir)) {
    const dbPath = join(groupsDir, name, "cache", "state.db");
    if (!existsSync(dbPath)) continue;
    let db;
    try {
      db = new Database(dbPath, { readonly: true, fileMustExist: true });
      for (const row of db.prepare("SELECT session_id, task_id, role FROM task_links WHERE session_id IS NOT NULL").all()) {
        const record = records.get(row.session_id);
        if (record) record.referencedBy.push(`task_link:${row.task_id}:${row.role ?? "?"}`);
      }
      for (const row of db.prepare("SELECT session_id, task_id, role, status FROM task_runs WHERE session_id IS NOT NULL").all()) {
        const record = records.get(row.session_id);
        if (record) record.referencedBy.push(`task_run:${row.task_id}:${row.role}:${row.status}`);
      }
    } catch {
      // audit is best-effort; missing/locked DB must not stop it
    } finally {
      db?.close();
    }
  }
}

function readdirSyncSafe(path) {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

const records = await collectSessions();
collectReferences(records);
const now = Date.now();
const items = [...records.values()].map((record) => {
  const ageDays = record.updatedAt > 0 ? (now - record.updatedAt) / 86_400_000 : undefined;
  const persistent = ["coordinator", "group", "worker"].includes(record.kind);
  const referenced = record.referencedBy.length > 0;
  const stale = ageDays !== undefined && ageDays >= staleDays && !referenced;
  return {
    ...record,
    ageDays: ageDays === undefined ? null : Number(ageDays.toFixed(1)),
    persistent,
    status: referenced ? "referenced" : stale ? "stale-review" : "unreferenced-recent",
  };
});
items.sort((a, b) => {
  const rank = { "stale-review": 0, "unreferenced-recent": 1, referenced: 2 };
  return (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (b.ageDays ?? 0) - (a.ageDays ?? 0);
});
const counts = items.reduce((acc, item) => {
  acc[item.status] = (acc[item.status] ?? 0) + 1;
  acc[`kind:${item.kind}`] = (acc[`kind:${item.kind}`] ?? 0) + 1;
  return acc;
}, {});

if (asJson) {
  console.log(JSON.stringify({ generatedAt: now, stateDir, staleDays, counts, items }, null, 2));
} else {
  console.log(`只读会话审计：${stateDir}`);
  console.log(`session 总数：${items.length}；stale 阈值：${staleDays} 天；不会删除、不会归档。`);
  console.log("状态                 类型         年龄(天)  sessionId  分组  引用");
  for (const item of items) {
    console.log(
      `${String(item.status).padEnd(18)} ${String(item.kind).padEnd(12)} ${String(item.ageDays ?? "?").padStart(8)}  ${item.sessionId}  ${item.groups.join(",")}  ${item.referencedBy.join(",") || "-"}`,
    );
  }
  console.log(`\n汇总：${Object.entries(counts).map(([key, value]) => `${key}=${value}`).join("，")}`);
  console.log("active 未知；stale-review 也只是候选，必须人工确认。");
}
