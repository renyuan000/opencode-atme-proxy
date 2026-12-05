import { formatLocalTime, truncate } from "./util.js";
export class OwnerDigestService {
    options;
    constructor(options) {
        this.options = options;
    }
    async send(messages, items, options = {}) {
        const byId = new Map(items.map((item) => [item.messageId, item]));
        const ownerId = this.options.ownerOpenId();
        const minAttentionConfidence = this.options.minAttentionConfidence ?? 0.7;
        const lines = [];
        const related = [];
        const attention = [];
        for (const message of messages) {
            const item = byId.get(message.messageId);
            const external = item?.ownership === "external" && (item.ownershipConfidence ?? 0) >= 0.6;
            if (!item?.relevant || external)
                continue;
            related.push(message);
            const mentionedOwner = ownerId
                ? message.mentions.some((mention) => mention.id === ownerId)
                : false;
            if (mentionedOwner ||
                (item.ownerAttention === true && item.confidence >= minAttentionConfidence) ||
                (item.ownerUncertain === true && item.confidence >= 0.5)) {
                attention.push(message);
            }
        }
        const highlighted = options.force
            ? related.length > 0
                ? related
                : items.length === 0
                    ? messages.slice(0, 5)
                    : []
            : attention;
        if (!options.force && highlighted.length === 0)
            return;
        const senderNames = new Map();
        await Promise.all(highlighted.slice(0, 8).map(async (message) => {
            senderNames.set(message.messageId, await this.options.resolveSenderLabel(message));
        }));
        for (const message of highlighted.slice(0, 8)) {
            const item = byId.get(message.messageId);
            const sender = senderNames.get(message.messageId) ?? "成员";
            const time = formatLocalTime(message.createdAt);
            const reason = item?.reason ? `｜判断：${truncate(item.reason, 80)}` : "";
            const action = item?.actionability ? `｜类型：${item.actionability}` : "";
            const confidence = item?.confidence !== undefined ? `｜置信度：${Math.round(item.confidence * 100)}%` : "";
            lines.push([
                `• ${time} ${sender}${action}${confidence}${reason}`,
                `  > ${truncate(message.text.replace(/\s+/g, " "), 160)}`,
            ].join("\n"));
        }
        const summary = options.force
            ? related.length > 0
                ? `与你相关 ${related.length} 条，共 ${messages.length} 条`
                : `本轮 ${messages.length} 条，未识别出与本群职责强相关的消息`
            : `需关注 ${attention.length} 条，共 ${messages.length} 条`;
        const first = messages[0];
        const group = first
            ? await this.options.groupLabel(first.chat.id, first.chat.name)
            : "未知群";
        const highlightedMessages = highlighted.slice(0, 8);
        const messageLinks = await Promise.all(highlightedMessages.map((message) => this.resolveMessageLink(message)));
        const firstLink = messageLinks.find((link) => Boolean(link)) ??
            (first ? await this.resolveMessageLink(first) : undefined);
        const attentionIds = await Promise.all(highlightedMessages.map(async (message) => {
            const item = byId.get(message.messageId);
            return item?.ownerAttention || item?.ownerUncertain
                ? await this.options.rememberAttention(message, item)
                : undefined;
        }));
        const view = {
            title: `群消息分析 · ${group}`,
            subtitle: summary,
            sections: highlightedMessages.map((message, index) => {
                const item = byId.get(message.messageId);
                const link = messageLinks[index];
                const attentionId = attentionIds[index];
                const confidence = item?.confidence !== undefined ? `${Math.round(item.confidence * 100)}%` : "未知";
                const decision = item?.ownerAction
                    ? "需要你执行/决策"
                    : item?.ownerUncertain
                        ? "不确定，待你判断"
                        : item?.ownerAttention
                            ? "需要你关注"
                            : "仅作参考";
                return {
                    title: `${formatLocalTime(message.createdAt)} ${senderNames.get(message.messageId) ?? "成员"}`,
                    ...(item?.actionability ? { meta: `${item.actionability} · ${confidence}` } : {}),
                    quote: truncate(message.text.replace(/\s+/g, " "), 160),
                    ...(item?.reason
                        ? {
                            detail: [
                                `判断依据：${truncate(item.reason, 160)}`,
                                `判断点：${decision}；置信度 ${confidence}`,
                                ...(item.confidence < 0.7
                                    ? ["参考要点：模型不确定，以上仅作为待判断信息。"]
                                    : []),
                            ].join("\n"),
                        }
                        : {}),
                    ...(link ? { link: { label: "查看原消息", url: link } } : {}),
                    ...(attentionId
                        ? {
                            actions: [
                                { label: "建任务并分析", action: "attention_task", taskId: attentionId, type: "primary" },
                                { label: "仅知会", action: "attention_ack", taskId: attentionId },
                                { label: "忽略", action: "attention_ignore", taskId: attentionId },
                            ],
                        }
                        : {}),
                };
            }),
            ...(first
                ? {
                    link: firstLink
                        ? { label: "打开原消息", url: firstLink }
                        : { label: "打开群聊", url: this.chatLink(first.chat.id) },
                }
                : {}),
        };
        if (this.options.sendOwnerNotification) {
            await this.options.sendOwnerNotification(view);
        }
        else {
            await this.options.sendToOwner([
                `群消息分析（${group}）：${summary}`,
                ...(first ? [`群聊：${this.chatLink(first.chat.id)}`] : []),
                ...lines,
            ].join("\n\n"));
        }
    }
    chatLink(chatId) {
        return `https://applink.feishu.cn/client/chat/open?openChatId=${encodeURIComponent(chatId)}`;
    }
    async resolveMessageLink(message) {
        if (message.messageLink)
            return message.messageLink;
        try {
            return (await this.options.platform.fetchMessage?.(message.messageId))?.messageLink;
        }
        catch {
            return undefined;
        }
    }
}
//# sourceMappingURL=owner-digest-service.js.map