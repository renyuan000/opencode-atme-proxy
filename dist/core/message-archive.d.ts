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
    importArchived(message: ArchivedMessage): void;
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
    private readonly indexFor?;
    private readonly stores;
    constructor(layout: GroupStateLayout, logger?: Logger, indexFor?: ((chatId: string, messageId: string) => {
        quarter: string;
    } | undefined) | undefined);
    forChat(chatId: string): QuarterMessageArchive;
    close(): void;
}
/**
 * Routes a chat's messages into year/quarter SQLite files while keeping the
 * existing single-file archive as a read-only legacy fallback during migration.
 */
export declare class QuarterMessageArchive {
    private readonly dir;
    private readonly chatId;
    private readonly logger;
    private readonly indexFor?;
    private readonly dbs;
    private readonly legacy?;
    constructor(dir: string, chatId: string, logger?: Logger, legacyPath?: string, indexFor?: ((chatId: string, messageId: string) => {
        quarter: string;
    } | undefined) | undefined);
    private quarterPath;
    private dbForQuarter;
    private dbForAt;
    private allDbs;
    appendContext(message: Parameters<MessageArchive["appendContext"]>[0], platform?: string, chatId?: string): void;
    append(message: IncomingMessage, addressedTo?: string[], options?: Parameters<MessageArchive["append"]>[2]): void;
    appendOutbound(input: Parameters<MessageArchive["appendOutbound"]>[0]): void;
    attachQuote(chatId: string, messageId: string, quote: QuoteSnapshot): void;
    recent(chatId: string, limit?: number, since?: number): ArchivedMessage[];
    find(chatId: string, messageIds: string[]): ArchivedMessage[];
    thread(chatId: string, threadId: string, limit?: number): ArchivedMessage[];
    replyChain(chatId: string, messageId: string, maxDepth?: number): ArchivedMessage[];
    clearQuoteSources(quoteChatId: string, messageIds: string[], at?: number): void;
    prune(chatId: string, before: number, keep?: Set<string>): string[];
    vacuum(): void;
    markRecalled(chatId: string, messageId: string): void;
    markDeleted(chatId: string, messageId: string): void;
    close(): void;
}
