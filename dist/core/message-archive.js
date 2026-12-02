import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createLogger } from "./logger.js";
export class MessageArchive {
    logger;
    db;
    constructor(path, logger = createLogger({ scope: "message-archive" })) {
        this.logger = logger;
        mkdirSync(dirname(path), { recursive: true });
        this.db = new Database(path);
        this.db.exec("PRAGMA journal_mode = WAL");
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT,
        text TEXT NOT NULL,
        at INTEGER NOT NULL,
        reply_to_message_id TEXT,
        thread_id TEXT,
        mentions_json TEXT NOT NULL DEFAULT '[]',
        addressed_to_json TEXT NOT NULL DEFAULT '[]',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, message_id)
      );
      CREATE INDEX IF NOT EXISTS idx_messages_chat_at
        ON messages(chat_id, at);
      CREATE INDEX IF NOT EXISTS idx_messages_reply
        ON messages(chat_id, reply_to_message_id);
      CREATE INDEX IF NOT EXISTS idx_messages_thread
        ON messages(chat_id, thread_id);
    `);
    }
    appendContext(message, platform = "feishu", chatId) {
        const targetChat = chatId ?? "";
        const exists = this.db
            .prepare("SELECT 1 FROM messages WHERE chat_id = ? AND message_id = ?")
            .get(targetChat, message.messageId);
        if (exists)
            return;
        this.db.prepare(`INSERT OR IGNORE INTO messages(
        chat_id, message_id, platform, sender_id, sender_name, text, at,
        reply_to_message_id, thread_id, mentions_json, addressed_to_json,
        attachments_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(targetChat, message.messageId, platform, message.senderId, message.senderName ?? null, message.text, message.at, message.replyToMessageId ?? null, message.threadId ?? null, JSON.stringify([]), JSON.stringify(message.addressedTo ?? []), JSON.stringify(message.attachments ?? []), Date.now());
    }
    append(message, addressedTo = []) {
        const exists = this.db
            .prepare("SELECT 1 FROM messages WHERE chat_id = ? AND message_id = ?")
            .get(message.chat.id, message.messageId);
        if (exists)
            return;
        this.db
            .prepare(`INSERT OR IGNORE INTO messages(
          chat_id, message_id, platform, sender_id, sender_name, text, at,
          reply_to_message_id, thread_id, mentions_json, addressed_to_json,
          attachments_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(message.chat.id, message.messageId, message.platform, message.sender.id, message.sender.displayName ?? null, message.text, message.createdAt, message.replyToMessageId ?? null, message.threadId ?? null, JSON.stringify(message.mentions.map((mention) => mention.id)), JSON.stringify(addressedTo), JSON.stringify(message.attachments ?? []), Date.now());
    }
    recent(chatId, limit = 50, since = 0) {
        const rows = this.db
            .prepare(`SELECT * FROM messages
         WHERE chat_id = ? AND at >= ?
         ORDER BY at DESC LIMIT ?`)
            .all(chatId, since, limit);
        return rows.reverse().map((row) => this.toMessage(row));
    }
    find(chatId, messageIds) {
        if (messageIds.length === 0)
            return [];
        const placeholders = messageIds.map(() => "?").join(",");
        const rows = this.db
            .prepare(`SELECT * FROM messages WHERE chat_id = ? AND message_id IN (${placeholders}) ORDER BY at`)
            .all(chatId, ...messageIds);
        return rows.map((row) => this.toMessage(row));
    }
    thread(chatId, threadId, limit = 50) {
        const rows = this.db
            .prepare(`SELECT * FROM messages
         WHERE chat_id = ? AND thread_id = ?
         ORDER BY at DESC LIMIT ?`)
            .all(chatId, threadId, limit);
        return rows.reverse().map((row) => this.toMessage(row));
    }
    replyChain(chatId, messageId, maxDepth = 5) {
        const result = [];
        let current = messageId;
        const seen = new Set();
        for (let depth = 0; depth < maxDepth; depth += 1) {
            if (seen.has(current))
                break;
            seen.add(current);
            const row = this.db
                .prepare("SELECT * FROM messages WHERE chat_id = ? AND message_id = ?")
                .get(chatId, current);
            if (!row)
                break;
            const message = this.toMessage(row);
            result.push(message);
            if (!message.replyToMessageId)
                break;
            current = message.replyToMessageId;
        }
        return result.reverse();
    }
    markRecalled(chatId, messageId) {
        this.db
            .prepare(`UPDATE messages
         SET text = ?, attachments_json = ?, updated_at = ?
         WHERE chat_id = ? AND message_id = ?`)
            .run("[已撤回]", "[]", Date.now(), chatId, messageId);
    }
    close() {
        this.db.close();
    }
    toMessage(row) {
        return {
            platform: String(row.platform ?? "unknown"),
            chatId: String(row.chat_id ?? ""),
            messageId: String(row.message_id ?? ""),
            senderId: String(row.sender_id ?? ""),
            ...(typeof row.sender_name === "string" ? { senderName: row.sender_name } : {}),
            text: String(row.text ?? ""),
            at: Number(row.at ?? 0),
            ...(typeof row.reply_to_message_id === "string"
                ? { replyToMessageId: row.reply_to_message_id }
                : {}),
            ...(typeof row.thread_id === "string" ? { threadId: row.thread_id } : {}),
            mentions: this.parseArray(row.mentions_json),
            addressedTo: this.parseArray(row.addressed_to_json),
            attachments: this.parseJsonArray(row.attachments_json),
        };
    }
    parseArray(value) {
        return this.parseJsonArray(value).filter((item) => typeof item === "string");
    }
    parseJsonArray(value) {
        if (typeof value !== "string")
            return [];
        try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed : [];
        }
        catch (error) {
            this.logger.warn("failed to parse archived message field", { error: String(error) });
            return [];
        }
    }
}
export class ScopedMessageArchives {
    layout;
    logger;
    stores = new Map();
    constructor(layout, logger = createLogger({ scope: "message-archives" })) {
        this.layout = layout;
        this.logger = logger;
    }
    forChat(chatId) {
        const existing = this.stores.get(chatId);
        if (existing)
            return existing;
        const store = new MessageArchive(join(this.layout.dirFor(chatId), "cache", "messages.db"), this.logger.child(chatId));
        this.stores.set(chatId, store);
        return store;
    }
    close() {
        for (const store of this.stores.values())
            store.close();
        this.stores.clear();
    }
}
//# sourceMappingURL=message-archive.js.map