import type { AuditLog } from "./audit.js";
import type { AppConfig } from "./config.js";
import type { ChatContextStore } from "./chat-context.js";
import type { GroupWorkspaceManager } from "./group-workspace.js";
import type { LlmClient } from "./relevance.js";
import type { Logger } from "./logger.js";
import type { OwnerTargetStore } from "./owner-target.js";
import type { PlatformAdapter } from "./ports.js";
import type { IncomingMessage } from "./types.js";
export interface FileDownloadServiceOptions {
    config: AppConfig;
    stateDir: string;
    platform: PlatformAdapter;
    chatContext: ChatContextStore;
    ownerOpenId(): string | undefined;
    ownerTargets: OwnerTargetStore;
    findGroupMentionedIn(text: string): AppConfig["platforms"]["feishu"]["groups"][number] | undefined;
    groupWorkspace: GroupWorkspaceManager;
    resolveWorkspaceProjects(chatId: string): Promise<Array<{
        name: string;
        path: string;
    }>>;
    llm: LlmClient;
    safeReply(message: IncomingMessage, text: string): Promise<unknown>;
    markProcessed(message: IncomingMessage): Promise<unknown>;
    audit: AuditLog;
    logger: Logger;
}
export declare class FileDownloadService {
    private readonly options;
    private loaded;
    private readonly records;
    constructor(options: FileDownloadServiceOptions);
    fileDownloadKey(messageId: string, fileKey: string): string;
    localDay(ts?: number): string;
    private load;
    private flush;
    private isFileDownloadRequest;
    handle(message: IncomingMessage): Promise<boolean>;
    private pickFileCandidate;
}
