import type { GroupStateLayout } from "./group-state.js";
import type { Logger } from "./logger.js";
import type { IncomingMessage } from "./types.js";
export declare function quarterForTimestamp(at: number): string;
export interface QuoteSnapshot {
    messageId: string;
    chatId?: string;
    platform?: string;
    senderId?: string;
    senderName?: string;
    text: string;
    at?: number;
}
export interface ArchivedMessage {
    platform: string;
    chatId: string;
    messageId: string;
    senderId: string;
    senderName?: string;
    text: string;
    at: number;
    receivedAt: number;
    seq: number;
    direction: "inbound" | "outbound";
    replyToMessageId?: string;
    replyToChatId?: string;
    threadId?: string;
    sourceMessageId?: string;
    mentions: string[];
    mentionNames: string[];
    addressedTo: string[];
    attachments: Array<{
        kind: string;
        key?: string;
        name?: string;
        size?: number;
        mime?: string;
    }>;
    quote?: QuoteSnapshot;
    traceId?: string;
    originalText?: string;
    recalledAt?: number;
    deletedAt?: number;
    quoteInvalidatedAt?: number;
}
export declare class MessageArchive {
    private readonly logger;
    private readonly db;
    constructor(path: string, logger?: Logger);
    private migrate;
    private nextSeq;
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
    append(message: IncomingMessage, addressedTo?: string[], options?: {
        quote?: QuoteSnapshot;
        traceId?: string;
        replyToChatId?: string;
    }): void;
    appendOutbound(input: {
        chatId: string;
        platform: string;
        messageId: string;
        text: string;
        at?: number;
        senderId?: string;
        senderName?: string;
        replyToMessageId?: string;
        threadId?: string;
        sourceMessageId?: string;
        traceId?: string;
    }): void;
    attachQuote(chatId: string, messageId: string, quote: QuoteSnapshot): void;
    recent(chatId: string, limit?: number, since?: number): ArchivedMessage[];
    find(chatId: string, messageIds: string[]): ArchivedMessage[];
    thread(chatId: string, threadId: string, limit?: number): ArchivedMessage[];
    replyChain(chatId: string, messageId: string, maxDepth?: number): ArchivedMessage[];
    clearQuoteSources(quoteChatId: string, messageIds: string[], at?: number): void;
    vacuum(): void;
    prune(chatId: string, before: number, keep?: Set<string>): string[];
    markRecalled(chatId: string, messageId: string): void;
    markDeleted(chatId: string, messageId: string): void;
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
