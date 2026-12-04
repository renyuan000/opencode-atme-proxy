import type { GroupStateLayout } from "./group-state.js";
import type { Logger } from "./logger.js";
export interface MemberProfile {
    version: 1;
    platform: string;
    chatId: string;
    userId: string;
    groupName: string;
    names: string[];
    aliases: string[];
    summary: string;
    profile: string;
    description: string;
    roleHint: string;
    tags: string[];
    confidence: number;
    evidence: string[];
    updatedAt: number;
}
export interface MemberProfileUpdate {
    userId: string;
    groupName?: string;
    name?: string;
    aliases?: string[];
    summary?: string;
    profile?: string;
    description?: string;
    roleHint?: string;
    tags?: string[];
    confidence?: number;
    evidence?: string[];
}
export declare class MemberProfileStore {
    private readonly dir;
    private readonly platform;
    private readonly chatId;
    private readonly logger;
    private readonly profiles;
    private readonly paths;
    constructor(dir: string, platform: string, chatId: string, logger?: Logger);
    load(): Promise<void>;
    list(): MemberProfile[];
    get(userId: string): MemberProfile | undefined;
    observe(input: {
        userId: string;
        groupName?: string;
        name?: string;
        aliases?: string[];
    }, evidenceIds?: string[]): Promise<MemberProfile | undefined>;
    update(update: MemberProfileUpdate, evidenceIds?: string[]): Promise<MemberProfile | undefined>;
}
export declare class ScopedMemberProfiles {
    private readonly layout;
    private readonly stores;
    private readonly logger;
    constructor(layout: GroupStateLayout, logger?: Logger);
    load(): Promise<void>;
    forChat(chatId: string): MemberProfileStore;
}
