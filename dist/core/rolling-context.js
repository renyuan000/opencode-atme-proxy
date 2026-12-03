import { join } from "node:path";
import { createLogger } from "./logger.js";
import { readJsonFile, toErrorMessage, writeJsonAtomic } from "./util.js";
export class RollingContextStore {
    file;
    chatId;
    logger;
    current;
    constructor(file, chatId, logger) {
        this.file = file;
        this.chatId = chatId;
        this.logger = logger ?? createLogger({ scope: "rolling-context" });
    }
    async load() {
        try {
            const data = await readJsonFile(this.file, undefined);
            if (data?.context && typeof data.context.summary === "string") {
                this.current = data.context;
            }
        }
        catch (error) {
            this.logger.warn("failed to load rolling context", {
                chatId: this.chatId,
                error: toErrorMessage(error),
            });
        }
    }
    get() {
        return this.current;
    }
    async set(context) {
        this.current = context;
        await writeJsonAtomic(this.file, { version: 1, context });
    }
    async invalidateSource(messageId) {
        if (!this.current?.sourceMessageIds.includes(messageId))
            return false;
        this.current = {
            ...this.current,
            summary: "",
            decisions: [],
            openItems: [],
            sourceMessageIds: this.current.sourceMessageIds.filter((id) => id !== messageId),
            updatedAt: Date.now(),
        };
        await writeJsonAtomic(this.file, { version: 1, context: this.current });
        return true;
    }
}
export class ScopedRollingContext {
    layout;
    stores = new Map();
    logger;
    constructor(layout, logger) {
        this.layout = layout;
        this.logger = logger ?? createLogger({ scope: "rolling-context" });
    }
    async load() {
        for (const info of this.layout.all()) {
            await this.forChat(info.chatId).load();
        }
    }
    forChat(chatId) {
        const existing = this.stores.get(chatId);
        if (existing)
            return existing;
        const store = new RollingContextStore(join(this.layout.dirFor(chatId), "rolling-context.json"), chatId, this.logger.child(chatId));
        this.stores.set(chatId, store);
        return store;
    }
}
//# sourceMappingURL=rolling-context.js.map