import type { AppConfig } from "./config.js";
import type { DedupStore } from "./dedup.js";
import type { EvidenceStore } from "./evidence-store.js";
import type { Logger } from "./logger.js";
import type { OpenCodeBridge } from "./opencode.js";
import type { PlatformAdapter } from "./ports.js";
import type { TokenBucket } from "./rate-limit.js";
import type { IncomingMessage, NotificationView } from "./types.js";
import type { SentReplyStore } from "./sent-reply-store.js";
import { sha256, stableUuid, toErrorMessage } from "./util.js";

export interface NotificationServiceOptions {
  config: AppConfig;
  logger: Logger;
  platform: PlatformAdapter;
  bridge: OpenCodeBridge;
  sendLimiter: TokenBucket;
  evidence: EvidenceStore;
  outbound: { has(key: string, chatId?: string): boolean; add(key: string, chatId?: string): void; flush(): Promise<void>; delete(key: string, chatId?: string): void };
  sentReplies: SentReplyStore;
  chatNames: Map<string, { name: string; at: number }>;
  ownerOpenId(): string | undefined;
  archiveOutbound?(
    message: IncomingMessage,
    input: {
      text: string;
      sentMessageId: string;
      replyToMessageId?: string;
      sourceMessageId?: string;
    },
  ): void;
}

export class NotificationService {
  private readonly views = new Map<string, NotificationView>();

  constructor(private readonly options: NotificationServiceOptions) {}

  getNotificationView(messageId: string): NotificationView | undefined {
    return this.views.get(messageId);
  }

  setNotificationView(messageId: string, view: NotificationView): void {
    this.views.set(messageId, view);
    while (this.views.size > 100) {
      const oldest = this.views.keys().next().value as string | undefined;
      if (!oldest) break;
      this.views.delete(oldest);
    }
  }

  async sendToOwner(text: string, sourceMessageId?: string): Promise<boolean> {
    const openId = this.options.ownerOpenId();
    if (!openId) return false;
    try {
      await this.options.sendLimiter.take();
      const result = await this.options.platform.send(
        { kind: "user", userId: openId },
        {
          kind: "text",
          text,
          uuid: stableUuid("owner", openId, sha256(text).slice(0, 16)),
        },
      );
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
        } catch (error) {
          this.options.logger.warn("failed to record owner message", {
            error: toErrorMessage(error),
          });
        }
      }
      return true;
    } catch (error) {
      this.options.logger.error("failed to send to owner", {
        error: toErrorMessage(error),
      });
      return false;
    }
  }

  async sendOwnerReply(
    message: IncomingMessage,
    text: string,
    replyToMessageId?: string,
  ): Promise<boolean> {
    return (await this.sendOwnerReplyResult(message, text, replyToMessageId)).ok;
  }

  async sendOwnerReplyResult(
    message: IncomingMessage,
    text: string,
    replyToMessageId?: string,
  ): Promise<{ ok: boolean; messageId?: string }> {
    const openId = this.options.ownerOpenId();
    if (!openId) return { ok: false };
    try {
      await this.options.sendLimiter.take();
      const result = await this.options.platform.reply(
        { chatId: message.chat.id, messageId: replyToMessageId ?? message.messageId },
        { kind: "text", text, uuid: stableUuid("owner-reply", message.messageId, sha256(text).slice(0, 16)) },
      );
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
      } catch (error) {
        this.options.logger.warn("failed to record owner reply", {
          error: toErrorMessage(error),
        });
      }
      return { ok: true, messageId: result.messageId };
    } catch (error) {
      this.options.logger.warn("failed to reply to owner thread", {
        messageId: message.messageId,
        error: toErrorMessage(error),
      });
      return { ok: await this.sendToOwner(text, message.messageId) };
    }
  }

  async sendOwnerNotification(view: NotificationView): Promise<boolean> {
    return (await this.sendOwnerNotificationResult(view)).ok;
  }

  async sendOwnerNotificationResult(
    view: NotificationView,
  ): Promise<{ ok: boolean; messageId?: string }> {
    const openId = this.options.ownerOpenId();
    if (!openId) return { ok: false };
    const rendered = this.options.platform.renderNotification?.(view);
    const headerMeta = [view.headerMeta?.left, view.headerMeta?.right]
      .filter((value): value is string => Boolean(value))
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
    const message = rendered ?? { kind: "text" as const, text: fallback };
    try {
      await this.options.sendLimiter.take();
      const result = await this.options.platform.send(
        { kind: "user", userId: openId },
        { ...message, uuid: stableUuid("owner", openId, sha256(fallback).slice(0, 16)) },
      );
      if (result.messageId) this.setNotificationView(result.messageId, view);
      return { ok: true, ...(result.messageId ? { messageId: result.messageId } : {}) };
    } catch (error) {
      this.options.logger.warn("failed to send owner notification card", {
        error: toErrorMessage(error),
      });
      return { ok: false };
    }
  }

  sendToApprover(text: string): Promise<boolean> {
    return this.sendToOwner(text);
  }

  async safeReply(
    message: IncomingMessage,
    text: string,
    mentions?: Array<{ id: string; name?: string }>,
    replyToMessageId?: string,
  ): Promise<boolean> {
    return (await this.safeReplyResult(message, text, mentions, replyToMessageId)).ok;
  }

  async safeReplyResult(
    message: IncomingMessage,
    text: string,
    mentions?: Array<{ id: string; name?: string }>,
    replyToMessageId?: string,
  ): Promise<{ ok: boolean; messageId?: string }> {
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
      const result = await this.options.platform.reply(
        { chatId: message.chat.id, messageId: replyToMessageId ?? message.messageId },
        { kind: "text", text, ...(mentions?.length ? { mentions } : {}), uuid: stableUuid(key) },
      );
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
      } catch (error) {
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
    } catch (error) {
      const detail = (error as { response?: { data?: unknown } })?.response?.data;
      this.options.logger.error("failed to reply", {
        messageId: message.messageId,
        textLength: text.length,
        ...(detail ? { detail } : {}),
        error: toErrorMessage(error),
      });
      return { ok: false };
    }
  }

  async chatLabel(message: IncomingMessage): Promise<string> {
    const chatId = message.chat.id;
    const cached = this.options.chatNames.get(chatId);
    if (cached && Date.now() - cached.at < 6 * 3600_000) return cached.name;
    if (message.chat.name) {
      this.rememberChatName(chatId, message.chat.name);
      return message.chat.name;
    }
    const configured = this.options.config.platforms.feishu.groups.find(
      (group) => group.chatId === chatId,
    );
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

  rememberChatName(chatId: string, name: string): void {
    this.options.chatNames.set(chatId, { name, at: Date.now() });
  }

  async fetchChatName(chatId: string): Promise<string | undefined> {
    const client = this.options.bridge.getClient?.();
    if (!client) return undefined;
    try {
      const response: any = await (client as any).im.v1.chat.get({
        path: { chat_id: chatId },
      });
      if (typeof response?.data?.name === "string" && response.data.name) {
        return response.data.name;
      }
    } catch (error) {
      this.options.logger.debug("chat.get failed; trying raw request", {
        chatId,
        error: toErrorMessage(error),
      });
    }
    try {
      const raw: any = await (client as any).request({
        method: "GET",
        url: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
      });
      if (typeof raw?.data?.name === "string" && raw.data.name) return raw.data.name;
    } catch (error) {
      this.options.logger.debug("raw chat lookup failed", {
        chatId,
        error: toErrorMessage(error),
      });
    }
    return undefined;
  }
}
