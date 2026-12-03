import type { GroupStateLayout } from "./group-state.js";
import type { Logger } from "./logger.js";
export interface RollingContext {
    version: 1;
    chatId: string;
    summary: string;
    decisions: string[];
    openItems: string[];
    coversFrom: number;
    coversTo: number;
    sourceMessageIds: string[];
    updatedAt: number;
}
export declare class RollingContextStore {
    private readonly file;
    private readonly chatId;
    private readonly logger;
    private current?;
    constructor(file: string, chatId: string, logger?: Logger);
    load(): Promise<void>;
    get(): RollingContext | undefined;
    set(context: RollingContext): Promise<void>;
    invalidateSource(messageId: string): Promise<boolean>;
}
export declare class ScopedRollingContext {
    private readonly layout;
    private readonly stores;
    private readonly logger;
    constructor(layout: GroupStateLayout, logger?: Logger);
    load(): Promise<void>;
    forChat(chatId: string): RollingContextStore;
}
