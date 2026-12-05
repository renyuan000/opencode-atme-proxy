import type { PlatformAdapter } from "./ports.js";
import type { Classification, IncomingMessage, NotificationView } from "./types.js";
export interface OwnerDigestServiceOptions {
    platform: PlatformAdapter;
    sendOwnerNotification?(view: NotificationView): Promise<boolean>;
    sendToOwner(text: string): Promise<boolean>;
    ownerOpenId(): string | undefined;
    minAttentionConfidence?: number;
    groupLabel(chatId: string, fallback?: string): Promise<string>;
    resolveSenderLabel(message: IncomingMessage): Promise<string>;
    rememberAttention(message: IncomingMessage, classification: Classification): Promise<string>;
}
export declare class OwnerDigestService {
    private readonly options;
    private readonly pendingUncertain;
    constructor(options: OwnerDigestServiceOptions);
    send(messages: IncomingMessage[], items: Classification[], options?: {
        force?: boolean;
    }): Promise<void>;
    private chatLink;
    private resolveMessageLink;
}
