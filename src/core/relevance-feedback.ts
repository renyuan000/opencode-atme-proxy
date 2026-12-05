import type { Logger } from "./logger.js";
import { createLogger } from "./logger.js";
import { readJsonFile, toErrorMessage, writeJsonAtomic } from "./util.js";

export interface RelevanceFeedbackRecord {
  chatId: string;
  messageId?: string;
  text: string;
  verdict: "related" | "unrelated";
  at: number;
}

export class RelevanceFeedbackStore {
  private readonly records: RelevanceFeedbackRecord[] = [];
  private readonly logger: Logger;

  constructor(
    private readonly file: string,
    logger?: Logger,
  ) {
    this.logger = logger ?? createLogger({ scope: "relevance-feedback" });
  }

  async load(): Promise<void> {
    try {
      const data = await readJsonFile<{ version: 1; records: RelevanceFeedbackRecord[] }>(
        this.file,
        { version: 1, records: [] },
      );
      this.records.push(
        ...(data.records ?? []).filter(
          (item): item is RelevanceFeedbackRecord =>
            Boolean(item?.chatId && item.text && (item.verdict === "related" || item.verdict === "unrelated")),
        ),
      );
    } catch (error) {
      this.logger.warn("failed to load relevance feedback", { error: toErrorMessage(error) });
    }
  }

  list(chatId: string, limit = 6): string[] {
    return this.records
      .filter((item) => item.chatId === chatId)
      .slice(-limit)
      .map((item) => `${item.verdict === "related" ? "相关" : "无关"}：${item.text}`);
  }

  async add(
    chatId: string,
    text: string,
    verdict: "related" | "unrelated",
    messageId?: string,
  ): Promise<void> {
    const normalized = text.replace(/\s+/g, " ").trim().slice(0, 240);
    if (!normalized) return;
    this.records.push({
      chatId,
      ...(messageId ? { messageId } : {}),
      text: normalized,
      verdict,
      at: Date.now(),
    });
    while (this.records.length > 200) this.records.shift();
    try {
      await writeJsonAtomic(this.file, { version: 1, records: this.records });
    } catch (error) {
      this.logger.warn("failed to persist relevance feedback", { error: toErrorMessage(error) });
    }
  }
}
