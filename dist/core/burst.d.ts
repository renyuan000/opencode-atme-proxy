import type { IncomingMessage } from "./types.js";
import type { LlmClient } from "./relevance.js";
export declare function mergeBurst(base: IncomingMessage, followups: IncomingMessage[]): IncomingMessage;
export interface BurstGroupResult {
    selected: IncomingMessage[];
    rejected: IncomingMessage[];
    reason: string;
    usedFallback: boolean;
}
export declare function selectBurstExtensions(llm: LlmClient, base: IncomingMessage, candidates: IncomingMessage[]): Promise<BurstGroupResult>;
export interface LateFollowupOptions {
    ownerOpenId?: string;
    botOpenId?: string;
}
export declare function selectLateFollowups(llm: LlmClient, base: IncomingMessage, candidates: IncomingMessage[], context: IncomingMessage[], options?: LateFollowupOptions): Promise<BurstGroupResult>;
export declare function selectMentionContext(llm: LlmClient, base: IncomingMessage, candidates: IncomingMessage[], context: IncomingMessage[], options?: LateFollowupOptions): Promise<BurstGroupResult>;
