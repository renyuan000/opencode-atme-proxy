import type { Logger } from "./logger.js";
import type { LlmClient, LlmCompletion, LlmMessage } from "./relevance.js";
export interface FallbackLlmOptions {
    primary: LlmClient;
    fallback: LlmClient;
    logger: Logger;
    blockAfter?: number;
    cooldownMs?: number;
}
export declare class FallbackLlmClient implements LlmClient {
    private readonly options;
    private failures;
    private blockedUntil;
    private readonly blockAfter;
    private readonly cooldownMs;
    constructor(options: FallbackLlmOptions);
    complete(messages: LlmMessage[], signal?: AbortSignal): Promise<LlmCompletion>;
}
