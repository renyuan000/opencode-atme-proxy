import type { Logger } from "./logger.js";
export interface RelevanceFeedbackRecord {
    chatId: string;
    messageId?: string;
    text: string;
    verdict: "related" | "unrelated";
    at: number;
}
export declare class RelevanceFeedbackStore {
    private readonly file;
    private readonly records;
    private readonly logger;
    constructor(file: string, logger?: Logger);
    load(): Promise<void>;
    list(chatId: string, limit?: number): string[];
    add(chatId: string, text: string, verdict: "related" | "unrelated", messageId?: string): Promise<void>;
}
