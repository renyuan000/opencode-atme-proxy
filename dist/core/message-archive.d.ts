import type { GroupStateLayout } from "./group-state.js";
import type { Logger } from "./logger.js";
import type { IncomingMessage } from "./types.js";
export interface ArchivedMessage {
    platform: string;
    chatId: string;
    messageId: string;
    senderId: string;
    senderName?: string;
    text: string;
    at: number;
    replyToMessageId?: string;
    threadId?: string;
    mentions: string[];
    addressedTo: string[];
    attachments: Array<{
        kind: string;
        key?: string;
        name?: string;
        size?: number;
        mime?: string;
    }>;
}
export declare class MessageArchive {
    private readonly logger;
    private readonly db;
    constructor(path: string, logger?: Logger);
    appendContext(message: {
        messageId: string;
        senderId: string;
        senderName?: string;
        text: string;
        at: number;
        replyToMessageId?: string;
        threadId?: string;
        mentionMe: boolean;
        mentionBot: boolean;
        addressedTo?: string[];
        attachments?: Array<{
            kind: string;
            key?: string;
            name?: string;
            size?: number;
            mime?: string;
        }>;
    }, platform?: string, chatId?: string): void;
    append(message: IncomingMessage, addressedTo?: string[]): void;
    recent(chatId: string, limit?: number, since?: number): ArchivedMessage[];
    find(chatId: string, messageIds: string[]): ArchivedMessage[];
    thread(chatId: string, threadId: string, limit?: number): ArchivedMessage[];
    replyChain(chatId: string, messageId: string, maxDepth?: number): ArchivedMessage[];
    markRecalled(chatId: string, messageId: string): void;
    close(): void;
    private toMessage;
    private parseArray;
    private parseJsonArray;
}
export declare class ScopedMessageArchives {
    private readonly layout;
    private readonly logger;
    private readonly stores;
    constructor(layout: GroupStateLayout, logger?: Logger);
    forChat(chatId: string): MessageArchive;
    close(): void;
}
