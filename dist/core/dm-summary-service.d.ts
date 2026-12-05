import type { AuditLog } from "./audit.js";
import type { ChatContextStore } from "./chat-context.js";
import type { AppConfig } from "./config.js";
import type { ScopedDmContext } from "./dm-context.js";
import type { Logger } from "./logger.js";
import type { OpenCodeBridge } from "./opencode.js";
import type { SessionManager } from "./session-manager.js";
export interface DmSummaryServiceOptions {
    config: AppConfig;
    chatContext: ChatContextStore;
    dmContext: ScopedDmContext;
    sessionManager: SessionManager;
    bridge: OpenCodeBridge;
    resolveProject(chatId: string): Promise<{
        worktree: string;
    }>;
    conversationIdFor(platform: string, chatId: string, kind: "group" | "dm"): string;
    audit: AuditLog;
    logger: Logger;
}
export declare class DmSummaryService {
    private readonly options;
    constructor(options: DmSummaryServiceOptions);
    refresh(platform: string, chatId: string): Promise<void>;
}
