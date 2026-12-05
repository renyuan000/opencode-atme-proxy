import { createLogger } from "./logger.js";
import { readJsonFile, toErrorMessage, writeJsonAtomic } from "./util.js";
export class RelevanceFeedbackStore {
    file;
    records = [];
    logger;
    constructor(file, logger) {
        this.file = file;
        this.logger = logger ?? createLogger({ scope: "relevance-feedback" });
    }
    async load() {
        try {
            const data = await readJsonFile(this.file, { version: 1, records: [] });
            this.records.push(...(data.records ?? []).filter((item) => Boolean(item?.chatId && item.text && (item.verdict === "related" || item.verdict === "unrelated"))));
        }
        catch (error) {
            this.logger.warn("failed to load relevance feedback", { error: toErrorMessage(error) });
        }
    }
    list(chatId, limit = 6) {
        return this.records
            .filter((item) => item.chatId === chatId)
            .slice(-limit)
            .map((item) => `${item.verdict === "related" ? "相关" : "无关"}：${item.text}`);
    }
    async add(chatId, text, verdict, messageId) {
        const normalized = text.replace(/\s+/g, " ").trim().slice(0, 240);
        if (!normalized)
            return;
        this.records.push({
            chatId,
            ...(messageId ? { messageId } : {}),
            text: normalized,
            verdict,
            at: Date.now(),
        });
        while (this.records.length > 200)
            this.records.shift();
        try {
            await writeJsonAtomic(this.file, { version: 1, records: this.records });
        }
        catch (error) {
            this.logger.warn("failed to persist relevance feedback", { error: toErrorMessage(error) });
        }
    }
}
//# sourceMappingURL=relevance-feedback.js.map