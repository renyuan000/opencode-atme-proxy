import type { Logger } from "./logger.js";
import type { LlmClient, LlmCompletion, LlmMessage } from "./relevance.js";
import { toErrorMessage } from "./util.js";

export interface FallbackLlmOptions {
  primary: LlmClient;
  fallback: LlmClient;
  logger: Logger;
  blockAfter?: number;
  cooldownMs?: number;
}

export class FallbackLlmClient implements LlmClient {
  private failures = 0;
  private blockedUntil = 0;
  private readonly blockAfter: number;
  private readonly cooldownMs: number;

  constructor(private readonly options: FallbackLlmOptions) {
    this.blockAfter = options.blockAfter ?? 2;
    this.cooldownMs = options.cooldownMs ?? 5 * 60_000;
  }

  async complete(messages: LlmMessage[], signal?: AbortSignal): Promise<LlmCompletion> {
    const now = Date.now();
    if (this.failures < this.blockAfter || now >= this.blockedUntil) {
      try {
        const completion = await this.options.primary.complete(messages, signal);
        this.failures = 0;
        this.blockedUntil = 0;
        return completion;
      } catch (error) {
        this.failures += 1;
        if (this.failures >= this.blockAfter) {
          this.blockedUntil = now + this.cooldownMs;
        }
        this.options.logger.warn("filter primary model failed; using fallback", {
          failures: this.failures,
          cooldownSeconds: this.blockedUntil > now ? Math.ceil((this.blockedUntil - now) / 1000) : 0,
          error: toErrorMessage(error),
        });
      }
    }
    return this.options.fallback.complete(messages, signal);
  }
}
