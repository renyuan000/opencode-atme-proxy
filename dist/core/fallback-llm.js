import { toErrorMessage } from "./util.js";
export class FallbackLlmClient {
    options;
    failures = 0;
    blockedUntil = 0;
    blockAfter;
    cooldownMs;
    constructor(options) {
        this.options = options;
        this.blockAfter = options.blockAfter ?? 2;
        this.cooldownMs = options.cooldownMs ?? 5 * 60_000;
    }
    async complete(messages, signal) {
        const now = Date.now();
        if (this.failures < this.blockAfter || now >= this.blockedUntil) {
            try {
                const completion = await this.options.primary.complete(messages, signal);
                this.failures = 0;
                this.blockedUntil = 0;
                return completion;
            }
            catch (error) {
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
//# sourceMappingURL=fallback-llm.js.map