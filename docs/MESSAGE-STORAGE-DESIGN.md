# 消息存储与消息管理设计

| 项目 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 状态 | 方案定稿，分阶段实现 |
| 范围 | 群聊/私聊消息归档、引用链、跨聊天来源、撤回/删除、修正、清理、任务/审批关联 |
| 基线 | `main`，测试 239/239 |

> 本文定义目标方案，并标注当前实现差距。实现状态以代码和测试为准。

---

## 1. 决策摘要

```text
1. 每个群、每个私聊使用自己的 state 目录，不把不同聊天混进一个消息库。
2. 消息 DB 按聊天 + 年/季拆分：messages/<year>/<qn>.db。
3. state.db 每个聊天一个，不按季度拆，保存任务、审批、通知、索引和消息事件。
4. 季度消息 DB 不重复写正文；撤回/删除允许受控标记更新，并同步写 state.db.message_events。
5. 跨聊天只存指针和必要快照，不建全局跨聊天消息 DB。
6. 任务/审批/通知仍按来源聊天保存；跨群汇总通过轻量索引或启动扫描，后续可升级为 control.db。
```

核心原则：

- **消息归属清晰**：一条消息只属于一个聊天、一个季度。
- **正文只写一次**：修正和删除不覆盖历史正文。
- **跨聊天可追溯**：指针 + 快照 + 源聊天归档。
- **可清理**：季为单位归档/删除，避免永久膨胀。
- **可恢复**：撤回、删除、修正都有事件记录。

---

## 2. 目录结构

统一小写文件名：

```text
groups/<群名__短ID>/
  state.db
  messages/
    2026/
      q3.db
      q4.db
    2027/
      q1.db
```

私聊同样独立：

```text
groups/私聊__oc_xxx/
  state.db
  messages/
    2026/
      q4.db
```

说明：

- 下面是目标路径；当前 `state.db` 仍在 `cache/state.db`，消息已按季度拆分。
- `state.db`：该聊天的任务、审批、通知、索引、消息事件。
- `messages/YYYY/qN.db`：该聊天该季度的消息正文和引用关系。
- 季度消息 DB 之间不共享表；需要时由 `MessageStore` 路由。
- 不使用全局 `messages.db`，也不把多个群合并到一个消息库。

---

## 3. 季度消息库

每个 `qN.db` 只包含这个聊天、这个季度的消息。

```sql
CREATE TABLE messages (
  message_id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  sender_name TEXT,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  direction TEXT NOT NULL,            -- inbound | outbound
  reply_to_message_id TEXT,
  thread_id TEXT,
  source_message_id TEXT,             -- 出站回复对应的入站消息
  mentions_json TEXT NOT NULL DEFAULT '[]',
  mention_names_json TEXT NOT NULL DEFAULT '[]',
  addressed_to_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  quote_message_id TEXT,
  quote_chat_id TEXT,
  quote_platform TEXT,
  quote_sender_id TEXT,
  quote_sender_name TEXT,
  quote_text TEXT,
  quote_at INTEGER,
  trace_id TEXT,
  replaces_message_id TEXT,           -- 修正回复时指向旧回复
  created_at INTEGER NOT NULL
);

CREATE INDEX idx_messages_at ON messages(at, seq);
CREATE INDEX idx_messages_reply ON messages(reply_to_message_id);
CREATE INDEX idx_messages_thread ON messages(thread_id);
CREATE INDEX idx_messages_trace ON messages(trace_id);
CREATE INDEX idx_messages_quote ON messages(quote_chat_id, quote_message_id);
```

约束：

- `message_id` 在单聊天内唯一；跨聊天用 `chat_id + message_id` 标识。
- 正文不重复写入。撤回/删除允许受控更新标记，并保留 `original_text`、同步写 `state.db.message_events`。
- 机器人回复也写入同一时间线，`direction=outbound`。
- 引用快照只保存副本；源消息仍以源聊天 DB 为准。

---

## 4. state.db

`state.db` 每个聊天一个，按聊天连续使用，不按季度拆。

> 目标路径是聊天根目录 `state.db`；当前实现仍位于 `cache/state.db`，迁移后统一。

### 4.1 已有/目标表

```sql
tasks
task_events
task_links
task_runs
task_notifications
task_tombstones
outbox
approvals
pending_cards
message_index
message_events
migrations
```

### 4.2 消息索引

```sql
CREATE TABLE message_index (
  message_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  quarter TEXT NOT NULL,             -- 2026-q3
  direction TEXT NOT NULL,
  deleted_at INTEGER,
  recalled_at INTEGER,
  purged_at INTEGER,
  trace_id TEXT
);

CREATE INDEX idx_message_index_at ON message_index(at);
CREATE INDEX idx_message_index_trace ON message_index(trace_id);
```

作用：

- 撤回事件缺少原消息时间时，仍能定位季度 DB。
- 跨聊天引用只需要 `chat_id + message_id`，避免遍历所有季度。
- 清理时可以按季度、按时间筛选。
- `message_index` 只保留轻量元数据，不保存正文。

### 4.3 消息事件

```sql
CREATE TABLE message_events (
  event_id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  type TEXT NOT NULL,                -- recall | delete | correct | purge
  at INTEGER NOT NULL,
  actor_id TEXT,
  payload_json TEXT
);

CREATE INDEX idx_message_events_message ON message_events(message_id, at);
CREATE INDEX idx_message_events_type ON message_events(type, at);
```

事件是消息状态的唯一变更来源：

- `recall`：平台撤回
- `delete`：平台删除
- `correct`：修正机器人回复
- `purge`：本地清理正文

查询时：

```text
季度 DB 原始消息
  + state.db.message_events
  = 当前可见状态
```

### 4.4 审批/通知

`approvals`、`pending_cards`、`task_notifications` 最终应收进 `state.db`，不再使用分散的 `pending.json`、`approvals/*.json` 作为唯一状态来源。

目标：

- 审批卡：一条记录，包含 taskId、planHash、状态、卡片消息 ID、来源消息、超时时间。
- 通知：一条记录，包含 target、类型、幂等键、重试次数、下次重试时间。
- 任务状态变更和审批状态变更在同一事务内完成。

---

## 5. 写入与分季

### 5.1 季度边界

固定使用 `Asia/Shanghai`（UTC+08:00，无夏令时）计算季度：

```text
Q1: 01-01 00:00:00 到 03-31 23:59:59.999
Q2: 04-01 00:00:00 到 06-30 23:59:59.999
Q3: 07-01 00:00:00 到 09-30 23:59:59.999
Q4: 10-01 00:00:00 到 12-31 23:59:59.999
```

存储仍用 epoch 毫秒；季度目录只由该时间决定，避免宿主时区变化。

### 5.2 写入路由

```text
收到消息
  -> 计算 message.at 所属季度
  -> 打开 groups/<chat>/messages/<year>/<qn>.db
  -> 分配该季度内的 seq
  -> 写 messages
  -> 写 state.db.message_index
```

注意：

- 回填旧消息时写入对应历史季度，不写当前季度。
- 机器人回复写当前季度。
- `seq` 在单个季度内单调递增；跨季度按 `at`、`received_at` 排序。
- 写消息和写索引尽量在同一逻辑事务；跨 DB 无法原子时，索引可重放修复。

---

## 6. 读取与跨聊天

### 6.1 同聊天

```text
当前消息
  -> 当前聊天 state.db.message_index
  -> 对应季度 DB
  -> recent / find / replyChain
```

### 6.2 跨聊天引用

当前消息保存：

```text
quote_chat_id
quote_message_id
quote_at
quote_text
reply_to_chat_id
```

查询：

```text
当前消息
  -> quote_chat_id + quote_at
  -> 源聊天目录
  -> 源聊天 messages/<year>/<qn>.db
  -> 原始消息
  -> 源聊天 reply_to 链
```

补充规则：

- `quote_at` 缺失时，查源聊天 `state.db.message_index`。
- 本地找不到时，调用平台 `fetchMessage(message_id)`。
- 仍找不到时，按 `chat_id + 时间窗口` 调平台历史接口。
- 查到后写入源聊天的季度 DB 和 `message_index`。
- 查不到写负缓存，避免反复 API 调用。
- 群聊引用私聊内容时，必须检查可见性，不能默认注入群上下文。

### 6.3 跨季度

```text
message.at
  -> 对应季度 DB
```

回复链跨季度时：

1. 当前季度找父消息
2. 找不到按父消息 `at` 找上一季度
3. 仍找不到查 `message_index`
4. 仍找不到走远程补链
5. 超过限定季度数后停止，返回“链路不完整”

不允许无限向前扫描所有季度。

---

## 7. 撤回、删除、修正、清理

### 7.1 撤回/删除

平台事件：

```text
recalled / deleted
  -> state.db.message_events
  -> message_index.recalled_at / deleted_at
  -> 消息正文按策略处理
```

默认策略：

- 平台撤回：正文立即清空为 `[已撤回]`
- 平台删除：正文立即清空为 `[已删除]`
- `original_text` 仅在审计模式保留
- 附件引用清空
- 跨聊天引用快照同步失效
- 机器人回复如果引用了该消息，按配置撤回或标记失效

### 7.2 修正机器人回复

不覆盖旧回复：

```text
旧回复
  -> 标记 superseded_by = 新消息 ID
  -> 平台撤回旧回复（可选）

新回复
  -> replaces_message_id = 旧回复 ID
  -> 写入当前季度
```

审计可回答：

- 原回复是什么
- 为什么修正
- 谁触发
- 新回复是哪一条

### 7.3 清理

按聊天、按季度：

```text
普通消息保留期
被任务引用消息保留期
撤回/删除事件保留期
message_index 保留期
```

策略：

- 普通消息到期：清正文/附件，保留 `message_id + at + 季度 + 状态`。
- 整个季度无引用：季度 DB 可归档或删除。
- 被任务/审批引用：延迟到任务归档后再清理。
- 跨聊天快照：源清理时同步置空或标记失效。
- 清理后执行 `VACUUM` / WAL checkpoint。

建议默认：

```text
普通消息：180 天
撤回/删除事件：180 天
最小 tombstone：30 天
任务引用消息：任务归档后 30 天
季度 DB：按 retention 归档，不无限保留
```

---

## 8. 任务、通知、审批

任务和消息分库，不混在 `messages` 中。

当前状态：

- 任务：来源聊天的 `state.db`
- 通知：发到 owner 私聊
- 审批：pending/approval 仍部分在 JSON
- 跨群汇总：目前没有统一全局索引

目标：

- 审批、pending、通知全部进 `state.db`，以 DB 状态为准。
- 任务状态、审批状态、消息事件使用 `task_id`、`message_id`、`trace_id` 关联。
- owner 私聊需要跨群查询时，增加轻量全局控制索引（只存 id、chat、状态、时间），不复制正文。
- 不在 messages DB 中存任务状态。

---

## 9. 当前实现差距

当前代码已具备：

- 群/私聊消息归档
- 入站/出站方向
- 引用快照、跨聊天来源
- `reply_to` / `thread` / `mentions` / `addressed_to`
- `at`、`received_at`、`seq`、`trace_id`
- 撤回/删除保留原文
- 机器人回复进入消息时间线
- 跨聊天引用注入 reply/analysis prompt
- `messages/<year>/<qn>.db` 分季
- 每聊天 `state.db.message_index`
- `state.db.message_events`
- 季度消息库拆分与跨季度路由
- 消息清理/retention/purge
- legacy `cache/messages.db` 一次性迁移

尚未实现：

- 修正回复 `replaces_message_id`
- 私聊历史回填
- 审批/pending 全面迁入 `state.db`
- 跨群任务/审批全局索引
- 跨季度引用远程补链

当前实际路径：

```text
groups/<群>/messages/<year>/qN.db   新消息（按年/季拆分）
groups/<群>/cache/messages.db       旧库 legacy fallback
groups/<群>/cache/state.db          任务、事件、通知、消息索引
groups/<群>/pending.json            待审批（部分，待迁入 state.db）
groups/<群>/approvals/*.json        审批（部分，待迁入 state.db）
```

---

## 10. 季度 DB 写入规则

结论：**不做“过季只读”，也不做封存。**

- 季度只由消息 `at` 决定。
- 新消息进入当前季度，回填进入历史季度。
- 季度 DB 默认保持可写。
- 正文不重复写入；撤回/删除只做受控标记更新。
- 撤回、删除、修正同步写 `message_events`，并保留原文。
- 只有导出冷备份时才建议文件级只读。
- 不引入季度生命周期状态，不需要 `sealed_at`。

## 11. 最优性评估

### 11.1 对当前需求的匹配度

| 维度 | 评分 | 说明 |
|---|---:|---|
| 聊天归属隔离 | 9/10 | 每群/私聊独立 state，符合现有模型 |
| 清理/归档 | 9/10 | 按季度删除，避免单库膨胀 |
| 跨聊天追溯 | 7/10 | 指针 + 快照 + 源聊天，需索引和远程补链 |
| 查询复杂度 | 6/10 | 跨季度/跨聊天需要路由，不如单库 JOIN 简单 |
| 事务一致性 | 7/10 | state.db 可保证任务/事件；消息与索引跨库需补偿 |
| 备份/恢复 | 8/10 | 按聊天、按季度备份清晰 |
| 多群/多租户扩展 | 6/10 | 聊天数量多时文件数和路由成本上升 |

### 11.2 结论

**对当前“单实例、少量群、强聊天归属、需要清理”的场景，这是接近最优的方案。**

不是所有场景的最优解：

- 如果群数量很多、需要全局全文搜索，单实例单季度 DB 更好。
- 如果需要跨群任务/审批强一致，必须有全局控制库或索引。

最终判断：

```text
每聊天独立 state：正确
消息按聊天 + 年季拆 DB：正确
季度 DB 正文不重复写 + 受控标记 + state.db 事件：推荐
跨聊天只存指针和快照：正确
任务/审批/通知独立于消息：正确
全局 messages DB：不需要
```

---

## 12. 实施顺序

P0：

1. 建 `message_index`、`message_events`
2. 把当前 `cache/messages.db` 迁移到 `messages/<year>/<qn>.db`
3. 实现季度路由、跨季度 `replyChain`
4. 撤回/删除改走事件层
5. 补 retention/purge/VACUUM

P1：

6. 修正回复 `replaces_message_id`
7. 跨聊天远程补链 + 负缓存
8. 私聊历史回填
9. 审批/pending 迁入 `state.db`
10. 跨群任务/审批轻量索引

P2：

11. 季度 DB 归档/冷存储
12. 全局搜索/管理界面
13. 多账号/多租户隔离

---

## 13. 验收标准

- 同一聊天跨季度仍能查回复链
- 跨聊天引用能找到源消息和源聊天上下文
- 撤回/删除后正文不可见，事件可追溯
- 清理后 DB 文件可缩小，不残留原文
- 任务/审批不因消息清理丢失
- 旧季度 DB 删除后，索引和事件仍一致
- 无全局 messages DB
- 测试覆盖季度路由、跨季度引用、撤回/删除、清理、修正回复

---

## 14. 审核补遗（定稿前必须处理）

以下问题在初稿里描述不足，实施时必须补齐：

### 14.1 季度边界与写入规则

- `messages/<year>/<qn>.db` 只由消息 `at` 决定归属，不需要显式封存。
- 新消息自然进入当前季度；旧消息回填进入历史季度。
- 不做文件级只读，也不要求“封存标记”。
- 正文不重复写入；撤回/删除只做受控标记更新，并同步写事件。
- 季度边界按固定 `Asia/Shanghai`，不能跟随宿主时区变化。
- 只有在删除旧库前做一次迁移校验，不需要季度生命周期状态。

### 14.2 消息索引与事件是强依赖

没有 `message_index` / `message_events`，以下能力不成立：

- 撤回事件没有原消息 `at` 时定位季度
- 跨聊天引用只拿 messageId 时定位源记录
- 删除旧季度 DB 后仍保留撤回/删除状态
- 修正回复和原回复关联
- 清理后判断消息是否被任务引用

因此 P0 必须先落：

```text
state.db.message_index
state.db.message_events
```

而不是先做季度文件拆分。

### 14.3 崩溃一致性

消息正文在季度 DB，索引/事件在 `state.db`，天然是跨库写入。

需要定义：

- 写消息后写索引；索引失败可重放
- 撤回/删除先写事件，再更新可见状态
- 启动时做一次轻量对账：
  - 季度 DB 有、索引无 -> 补索引
  - 索引有、季度 DB 无 -> 标记 `missing`
- 不做无限全量扫描；只扫描当前季度 + 最近 N 个季度

### 14.4 远程补链

远程补链是兜底，不是主路径。必须：

- 先查本地索引
- 再 `fetchMessage(message_id)`
- 再按 `chat_id + 时间窗口` 查历史
- 成功后写回源聊天季度 DB 和索引
- 失败写负缓存
- 超时不能阻塞回复主流程
- 群聊引用私聊内容要经过可见性检查

### 14.5 任务/审批迁移

`state.db` 不应只做消息索引；审批和 pending 仍是 JSON 会导致：

- 审批状态与任务状态不一致
- 重启后重复卡片/重复提醒
- 跨聊天查询需要读大量 JSON

最终应把：

```text
pending.json
approvals/*.json
sent-replies.json
```

中的**状态字段**收进 `state.db`；正文/大对象可以留在文件，但状态必须以 DB 为准。

### 14.6 备份与恢复

按聊天目录备份：

```text
groups/<chat>/state.db
groups/<chat>/messages/
```

恢复时必须保证：

- state.db 的消息索引能对应季度 DB
- 缺失季度 DB 时消息标记为不可用，不返回假原文
- 不把旧的 state.db 和新的季度 DB 混用

### 14.7 隐私与可见性

跨聊天引用不能无条件注入：

- 私聊原文被群消息引用时，默认只对 owner 可见
- 群聊引用群聊：按群权限
- 快照本身也要带 `visibility`
- 清理私聊内容时，引用方快照同步失效

### 14.8 测试缺口

至少需要新增：

- 季度路由与边界
- 同季度/跨季度 replyChain
- message_index 定位与缺失
- 撤回/删除事件覆盖
- 跨聊天引用快照与源删除
- 清理后不残留正文
- state.db 与季度 DB 不一致时的对账

### 14.9 实施起点

P0 第一刀不是直接拆季度文件，而是：

```text
1. 给 state.db 加 message_index / message_events
2. 消息入库时写索引
3. 撤回/删除写事件
4. 查询先走索引，再走当前 messages.db
5. 通过测试后再拆季度文件
```

这样能先解决撤回/删除/跨聊天定位，再迁移物理文件。

---

## 15. 审核结论

初稿方向正确，但缺了：

- 季度边界与受控写入规则（不强制文件只读）
- 索引/事件与正文的跨库一致性
- 远程补链的边界
- 审批 JSON 的迁移
- 隐私可见性
- 备份恢复和测试

补齐这些后，方案才可作为实施基线。

当前实施顺序修正为：

```text
P0-1  state.db: message_index / message_events
P0-2  入库/撤回/删除写索引和事件
P0-3  查询通过索引定位当前消息库
P0-4  拆分季度消息库
P0-5  清理、VACUUM、跨季度补链
```

---

## 16. 实施记录

### 2026-12-03

已完成：

- `state.db` 新增 `message_index`
- `state.db` 新增 `message_events`
- 入站消息归档时写索引
- 机器人出站回复归档时写索引
- 撤回/删除时写 `recall` / `delete` 事件并更新索引状态
- 撤回机器人回复时同步标记索引
- 新增 `quarterForTimestamp`，统一季度计算
- 测试 240/240

尚未完成：

- `messages.db` 尚未拆成 `messages/<year>/<qn>.db`
- 查询尚未完全改为“索引定位季度 DB”
- `message_events` 尚未参与读取投影
- retention / purge / VACUUM 未接入
- 修正回复 `replaces_message_id` 未接入
- 审批/pending JSON 尚未迁入 `state.db`


---

## 17. 关联文档

- 上下文分层、滑动摘要、画像和 token 预算：`docs/CONTEXT-ASSEMBLY-DESIGN.md`

### 2026-12-03 retention 初版

- 新增 `messageRetention` 配置：
  - `enabled`
  - `days` 默认 180
  - `sweepHours` 默认 24
  - `keepTaskReferenced`
- 新增 `MessageArchive.prune`
- 新增 `TaskStateDb.markMessagesPurged`
- 定时清理按聊天执行
- 默认保留任务、补充、候选/审批消息
- 测试 244/244

仍需：

- 跨聊天引用快照同步失效
- 季度 DB 拆分
- `VACUUM` / WAL checkpoint
- 清理后的来源上下文提示

### 2026-12-03 引用失效与 VACUUM

- 新增 `quote_invalidated_at`
- 消息撤回/删除时，跨聊天引用快照同步失效
- retention 清理后，跨聊天引用快照同步失效
- 清理后对当前消息库执行 `wal_checkpoint(TRUNCATE)` + `VACUUM`
- 新增回归测试
- 测试 245/245

仍需：

- 季度 DB 拆分
- 清理后的来源上下文提示
- 修正回复 `replaces_message_id`

### 2026-12-03 季度消息库拆分

- 新增 `QuarterMessageArchive`
- 新消息按 `messages/<year>/<qn>.db` 路由
- 文件名为小写 `q1.db` ... `q4.db`
- 读取合并当前季度与历史季度
- 旧 `cache/messages.db` 作为 legacy fallback，暂不删除
- 跨季度 `recent/find/thread/replyChain` 已支持
- 旧库与新库按 message_id 去重
- 测试 246/246

仍需：

- 旧 `cache/messages.db` 下线
- 跨季度引用远程补链
- `VACUUM` 按季度执行

### 2026-12-03 旧库迁移

- `QuarterMessageArchive` 首次打开时自动迁移 `cache/messages.db`
- 按消息 `at` 写入对应季度 DB
- 保留引用、方向、撤回/删除、trace、原始文本等字段
- 迁移完成后写 `.legacy-migrated`
- 旧库暂时保留作为 fallback
- 迁移测试通过
- 测试 247/247

### 2026-12-03 查询使用 message_index

- `QuarterMessageArchive.find` 先按 `state.db.message_index` 定位季度
- 只有索引缺失时才回退扫描季度库和 legacy
- 跨聊天引用、撤回/删除、修正定位都会走索引优先
- 测试 247/247
