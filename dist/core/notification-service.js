import { sha256, stableUuid, toErrorMessage } from "./util.js";
export class NotificationService {
    options;
    views = new Map();
    constructor(options) {
        this.options = options;
    }
    getNotificationView(messageId) {
        return this.views.get(messageId);
    }
    setNotificationView(messageId, view) {
        this.views.set(messageId, view);
        while (this.views.size > 100) {
            const oldest = this.views.keys().next().value;
            if (!oldest)
                break;
            this.views.delete(oldest);
        }
    }
    async sendToOwner(text, sourceMessageId) {
        const openId = this.options.ownerOpenId();
        if (!openId)
            return false;
        try {
            await this.options.sendLimiter.take();
            const result = await this.options.platform.send({ kind: "user", userId: openId }, {
                kind: "text",
                text,
                uuid: stableUuid("owner", openId, sha256(text).slice(0, 16)),
            });
            if (sourceMessageId) {
                try {
                    await this.options.sentReplies.add({
                        platform: "feishu",
                        chatId: `user:${openId}`,
                        senderLabel: "机器人",
                        sourceMessageId,
                        sentMessageId: result.messageId,
                        text,
                        sourceText: "",
                        sentAt: Date.now(),
                    });
                }
                catch (error) {
                    this.options.logger.warn("failed to record owner message", {
                        error: toErrorMessage(error),
                    });
                }
            }
            return true;
        }
        catch (error) {
            this.options.logger.error("failed to send to owner", {
                error: toErrorMessage(error),
            });
            return false;
        }
    }
    async sendOwnerReply(message, text, replyToMessageId) {
        return (await this.sendOwnerReplyResult(message, text, replyToMessageId)).ok;
    }
    async sendOwnerReplyResult(message, text, replyToMessageId) {
        const openId = this.options.ownerOpenId();
        if (!openId)
            return { ok: false };
        try {
            await this.options.sendLimiter.take();
            const result = await this.options.platform.reply({ chatId: message.chat.id, messageId: replyToMessageId ?? message.messageId }, { kind: "text", text, uuid: stableUuid("owner-reply", message.messageId, sha256(text).slice(0, 16)) });
            this.options.archiveOutbound?.(message, {
                text,
                sentMessageId: result.messageId,
                replyToMessageId: replyToMessageId ?? message.messageId,
                sourceMessageId: message.messageId,
            });
            try {
                await this.options.sentReplies.add({
                    platform: message.platform,
                    chatId: `user:${openId}`,
                    senderLabel: "机器人",
                    sourceMessageId: message.messageId,
                    sentMessageId: result.messageId,
                    text,
                    sourceText: message.text,
                    sentAt: Date.now(),
                });
            }
            catch (error) {
                this.options.logger.warn("failed to record owner reply", {
                    error: toErrorMessage(error),
                });
            }
            return { ok: true, messageId: result.messageId };
        }
        catch (error) {
            this.options.logger.warn("failed to reply to owner thread", {
                messageId: message.messageId,
                error: toErrorMessage(error),
            });
            return { ok: await this.sendToOwner(text, message.messageId) };
        }
    }
    async sendOwnerNotification(view) {
        return (await this.sendOwnerNotificationResult(view)).ok;
    }
    async sendOwnerNotificationResult(view) {
        const openId = this.options.ownerOpenId();
        if (!openId)
            return { ok: false };
        const rendered = this.options.platform.renderNotification?.(view);
        const headerMeta = [view.headerMeta?.left, view.headerMeta?.right]
            .filter((value) => Boolean(value))
            .join(" · ");
        const fallback = [
            view.title,
            ...(headerMeta ? [headerMeta] : []),
            ...(view.subtitle ? [view.subtitle] : []),
            "",
            ...view.sections.flatMap((section) => [
                `━━━━━━━━━━`,
                `${section.title}${section.meta ? ` · ${section.meta}` : ""}`,
                ...(section.quote ? [`> ${section.quote}`] : []),
                ...(section.detail ? [section.detail] : []),
                ...(section.link ? [`${section.link.label}：${section.link.url}`] : []),
            ]),
            ...(view.footer ? ["", view.footer] : []),
            ...(view.link ? [`${view.link.label}：${view.link.url}`] : []),
        ].join("\n");
        const message = rendered ?? { kind: "text", text: fallback };
        try {
            await this.options.sendLimiter.take();
            const result = await this.options.platform.send({ kind: "user", userId: openId }, { ...message, uuid: stableUuid("owner", openId, sha256(fallback).slice(0, 16)) });
            if (result.messageId)
                this.setNotificationView(result.messageId, view);
            return { ok: true, ...(result.messageId ? { messageId: result.messageId } : {}) };
        }
        catch (error) {
            this.options.logger.warn("failed to send owner notification card", {
                error: toErrorMessage(error),
            });
            return { ok: false };
        }
    }
    sendToApprover(text) {
        return this.sendToOwner(text);
    }
    async safeReply(message, text, mentions, replyToMessageId) {
        return (await this.safeReplyResult(message, text, mentions, replyToMessageId)).ok;
    }
    async safeReplyResult(message, text, mentions, replyToMessageId) {
        if (!text.trim()) {
            this.options.logger.warn("skip empty reply", { messageId: message.messageId });
            return { ok: false };
        }
        const mentionKey = mentions?.map((item) => item.id).join(",") ?? "";
        const key = `reply:${message.platform}:${message.messageId}:${sha256(`${text}:${mentionKey}`).slice(0, 12)}`;
        if (this.options.outbound.has(key, message.chat.id)) {
            this.options.logger.info("skip duplicate reply", {
                messageId: message.messageId,
            });
            return { ok: true };
        }
        try {
            await this.options.sendLimiter.take();
            const result = await this.options.platform.reply({ chatId: message.chat.id, messageId: replyToMessageId ?? message.messageId }, { kind: "text", text, ...(mentions?.length ? { mentions } : {}), uuid: stableUuid(key) });
            this.options.archiveOutbound?.(message, {
                text,
                sentMessageId: result.messageId,
                replyToMessageId: replyToMessageId ?? message.messageId,
                sourceMessageId: message.messageId,
            });
            this.options.outbound.add(key, message.chat.id);
            await this.options.outbound.flush();
            try {
                await this.options.sentReplies.add({
                    platform: message.platform,
                    chatId: message.chat.id,
                    ...(message.chat.name ? { chatName: message.chat.name } : {}),
                    senderLabel: message.sender.displayName ?? message.sender.id,
                    sourceMessageId: message.messageId,
                    sentMessageId: result.messageId,
                    text,
                    sourceText: message.text,
                    sentAt: Date.now(),
                });
            }
            catch (error) {
                this.options.logger.warn("failed to record sent reply", {
                    messageId: message.messageId,
                    error: toErrorMessage(error),
                });
            }
            await this.options.evidence.append({
                ts: Date.now(),
                platform: message.platform,
                chatId: message.chat.id,
                ...(message.chat.name ? { chatName: message.chat.name } : {}),
                messageId: message.messageId,
                direction: "outbound",
                origin: "reply",
                text,
            });
            return { ok: true, messageId: result.messageId };
        }
        catch (error) {
            const detail = error?.response?.data;
            this.options.logger.error("failed to reply", {
                messageId: message.messageId,
                textLength: text.length,
                ...(detail ? { detail } : {}),
                error: toErrorMessage(error),
            });
            return { ok: false };
        }
    }
    async chatLabel(message) {
        const chatId = message.chat.id;
        const cached = this.options.chatNames.get(chatId);
        if (cached && Date.now() - cached.at < 6 * 3600_000)
            return cached.name;
        if (message.chat.name) {
            this.rememberChatName(chatId, message.chat.name);
            return message.chat.name;
        }
        const configured = this.options.config.platforms.feishu.groups.find((group) => group.chatId === chatId);
        if (configured?.name && configured.name !== chatId) {
            this.rememberChatName(chatId, configured.name);
            return configured.name;
        }
        const name = await this.fetchChatName(chatId);
        if (name) {
            this.rememberChatName(chatId, name);
            return name;
        }
        return chatId;
    }
    rememberChatName(chatId, name) {
        this.options.chatNames.set(chatId, { name, at: Date.now() });
    }
    async fetchChatName(chatId) {
        const client = this.options.bridge.getClient?.();
        if (!client)
            return undefined;
        try {
            const response = await client.im.v1.chat.get({
                path: { chat_id: chatId },
            });
            if (typeof response?.data?.name === "string" && response.data.name) {
                return response.data.name;
            }
        }
        catch (error) {
            this.options.logger.debug("chat.get failed; trying raw request", {
                chatId,
                error: toErrorMessage(error),
            });
        }
        try {
            const raw = await client.request({
                method: "GET",
                url: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
            });
            if (typeof raw?.data?.name === "string" && raw.data.name)
                return raw.data.name;
        }
        catch (error) {
            this.options.logger.debug("raw chat lookup failed", {
                chatId,
                error: toErrorMessage(error),
            });
        }
        return undefined;
    }
}
//# sourceMappingURL=notification-service.js.map