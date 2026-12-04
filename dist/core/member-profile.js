import { mkdir, readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createLogger } from "./logger.js";
import { toErrorMessage, writeJsonAtomic } from "./util.js";
const UNSAFE = /[/\\:*?"<>|]/g;
function safe(value, max = 48) {
    return (value.replace(UNSAFE, "_").replace(/\s+/g, "_").trim() || "member").slice(0, max);
}
function clip(value, max) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function normalize(raw, fallback) {
    if (!raw || typeof raw.userId !== "string" || !raw.userId)
        return undefined;
    return {
        version: 1,
        platform: typeof raw.platform === "string" ? raw.platform : fallback.platform,
        chatId: typeof raw.chatId === "string" ? raw.chatId : fallback.chatId,
        userId: raw.userId,
        groupName: typeof raw.groupName === "string"
            ? raw.groupName.trim().slice(0, 48)
            : Array.isArray(raw.names) && typeof raw.names.at(-1) === "string"
                ? raw.names.at(-1).trim().slice(0, 48)
                : "",
        names: Array.isArray(raw.names)
            ? raw.names.filter((item) => typeof item === "string").slice(-5)
            : [],
        aliases: Array.isArray(raw.aliases)
            ? [...new Set(raw.aliases.filter((item) => typeof item === "string"))].slice(-8)
            : [],
        summary: clip(raw.summary, 80),
        profile: clip(raw.profile, 200),
        description: clip(raw.description, 500),
        roleHint: clip(raw.roleHint, 80),
        tags: Array.isArray(raw.tags)
            ? [...new Set(raw.tags.filter((item) => typeof item === "string"))].slice(0, 12)
            : [],
        confidence: typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
            ? Math.min(1, Math.max(0, raw.confidence))
            : 0,
        evidence: Array.isArray(raw.evidence)
            ? raw.evidence.filter((item) => typeof item === "string").slice(-20)
            : [],
        updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    };
}
export class MemberProfileStore {
    dir;
    platform;
    chatId;
    logger;
    profiles = new Map();
    paths = new Map();
    constructor(dir, platform, chatId, logger) {
        this.dir = dir;
        this.platform = platform;
        this.chatId = chatId;
        this.logger = logger ?? createLogger({ scope: "member-profile" });
    }
    async load() {
        await mkdir(this.dir, { recursive: true });
        let files = [];
        try {
            files = (await readdir(this.dir)).filter((name) => name.endsWith(".json"));
        }
        catch {
            return;
        }
        for (const file of files) {
            const path = join(this.dir, file);
            try {
                const raw = JSON.parse(await readFile(path, "utf8"));
                const profile = normalize(raw, {
                    platform: this.platform,
                    chatId: this.chatId,
                    userId: typeof raw.userId === "string" ? raw.userId : "",
                });
                if (!profile)
                    continue;
                const existing = this.profiles.get(profile.userId);
                if (!existing) {
                    this.profiles.set(profile.userId, profile);
                    this.paths.set(profile.userId, path);
                    continue;
                }
                const existingPath = this.paths.get(profile.userId);
                const incomingWins = profile.updatedAt >= existing.updatedAt;
                const keep = incomingWins ? profile : existing;
                const keepPath = incomingWins ? path : existingPath;
                const discardPath = incomingWins ? existingPath : path;
                if (discardPath && discardPath !== keepPath) {
                    await unlink(discardPath).catch(() => undefined);
                }
                this.profiles.set(profile.userId, keep);
                if (keepPath)
                    this.paths.set(profile.userId, keepPath);
            }
            catch (error) {
                this.logger.warn("failed to load member profile", { path, error: toErrorMessage(error) });
            }
        }
    }
    list() {
        return [...this.profiles.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    }
    get(userId) {
        return this.profiles.get(userId);
    }
    async observe(input, evidenceIds = []) {
        const groupName = input.groupName?.trim();
        const name = input.name?.trim();
        const aliases = (input.aliases ?? []).map((item) => item.trim()).filter(Boolean);
        if (!groupName && !name && aliases.length === 0)
            return this.profiles.get(input.userId);
        return this.update({
            userId: input.userId,
            ...(groupName ? { groupName } : {}),
            ...(name ? { name } : {}),
            ...(aliases.length > 0 ? { aliases } : {}),
        }, evidenceIds);
    }
    async update(update, evidenceIds = []) {
        const existing = this.profiles.get(update.userId);
        const name = update.name?.trim();
        const next = {
            version: 1,
            platform: this.platform,
            chatId: this.chatId,
            userId: update.userId,
            groupName: clip(update.groupName ?? name ?? existing?.groupName, 48),
            names: [
                ...(existing?.names ?? []),
                ...(update.groupName ? [update.groupName.trim()] : []),
                ...(name ? [name] : []),
            ]
                .filter((item) => item && item.trim().length > 0)
                .filter((item, index, all) => all.indexOf(item) === index)
                .slice(-5),
            aliases: [
                ...new Set([
                    ...(existing?.aliases ?? []),
                    ...((update.aliases ?? []).map((item) => item.trim()).filter(Boolean)),
                ]),
            ].slice(-8),
            summary: clip(update.summary ?? existing?.summary, 80),
            profile: clip(update.profile ?? existing?.profile, 200),
            description: clip(update.description ?? existing?.description, 500),
            roleHint: clip(update.roleHint ?? existing?.roleHint, 80),
            tags: [...new Set([...(update.tags ?? existing?.tags ?? [])])].slice(0, 12),
            confidence: typeof update.confidence === "number"
                ? Math.min(1, Math.max(0, update.confidence))
                : existing?.confidence ?? 0,
            evidence: [...new Set([...(existing?.evidence ?? []), ...evidenceIds, ...(update.evidence ?? [])])].slice(-20),
            updatedAt: Date.now(),
        };
        if (!next.summary &&
            !next.profile &&
            !next.description &&
            !next.groupName &&
            next.names.length === 0 &&
            next.aliases.length === 0) {
            return existing;
        }
        const nameChanged = Boolean(name && !(existing?.names ?? []).includes(name));
        const nextGroupName = (update.groupName ?? name)?.trim();
        const groupNameChanged = Boolean(nextGroupName && nextGroupName !== existing?.groupName);
        const aliasChanged = JSON.stringify(existing?.aliases ?? []) !== JSON.stringify(next.aliases);
        if (existing &&
            !nameChanged &&
            !groupNameChanged &&
            !aliasChanged &&
            existing.summary === next.summary &&
            existing.profile === next.profile &&
            existing.description === next.description) {
            return existing;
        }
        const filename = `${safe(next.groupName || next.names.at(-1) || name || next.userId)}__${safe(next.userId, 64)}.json`;
        const path = join(this.dir, filename);
        const previousPath = this.paths.get(next.userId);
        await mkdir(this.dir, { recursive: true });
        await writeJsonAtomic(path, next);
        if (previousPath && previousPath !== path) {
            await unlink(previousPath).catch(() => undefined);
        }
        const suffix = `__${safe(next.userId, 64)}.json`;
        for (const file of await readdir(this.dir).catch(() => [])) {
            if (file !== filename && file.endsWith(suffix)) {
                await unlink(join(this.dir, file)).catch(() => undefined);
            }
        }
        this.profiles.set(next.userId, next);
        this.paths.set(next.userId, path);
        return next;
    }
}
export class ScopedMemberProfiles {
    layout;
    stores = new Map();
    logger;
    constructor(layout, logger) {
        this.layout = layout;
        this.logger = logger ?? createLogger({ scope: "member-profiles" });
    }
    async load() {
        for (const info of this.layout.all()) {
            await this.forChat(info.chatId).load();
        }
    }
    forChat(chatId) {
        const existing = this.stores.get(chatId);
        if (existing)
            return existing;
        const store = new MemberProfileStore(join(this.layout.dirFor(chatId), "memory", "members"), "feishu", chatId, this.logger.child(chatId));
        this.stores.set(chatId, store);
        return store;
    }
}
//# sourceMappingURL=member-profile.js.map