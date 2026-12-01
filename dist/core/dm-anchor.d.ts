import type { Logger } from "./logger.js";
export interface DmAnchor {
    ownerId: string;
    dmChatId?: string;
    botMessageId?: string;
    taskId?: string;
    groupChatId?: string;
    groupName?: string;
    text: string;
    updatedAt: number;
}
export declare class DmAnchorStore {
    private readonly file;
    private anchors;
    private dirty;
    private readonly logger;
    constructor(file: string, logger?: Logger);
    load(): Promise<void>;
    get(ownerId: string, maxAgeMs?: number): DmAnchor | undefined;
    set(anchor: DmAnchor): void;
    clear(ownerId: string): void;
    flush(): Promise<void>;
}
