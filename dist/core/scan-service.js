import { extractDocumentText } from "./document.js";
import { formatLocalTime, readJsonFile, toErrorMessage, truncate, writeJsonAtomic } from "./util.js";
import { describeFilterFailure } from "./filter-error.js";
export class ScanService {
    options;
    failedFilterBatches = new Map();
    attentionBatches = new Map();
    filterFailureNotifiedAt = new Map();
    failedBatchesLoaded = false;
    attentionBatchesLoaded = false;
    constructor(options) {
        this.options = options;
    }
    async groupLabel(chatId, fallback) {
        const cached = this.options.chatContext.get(`feishu:${chatId}`)?.chatName ??
            this.options.config.platforms.feishu.groups.find((group) => group.chatId === chatId)?.name ??
            fallback;
        if (cached && cached !== chatId)
            return cached;
        try {
            const resolved = await this.options.chatLabelFor?.(chatId);
            if (resolved && resolved !== chatId)
                return resolved;
        }
        catch {
            // keep fallback
        }
        return cached ?? chatId;
    }
    async loadAttentionBatches() {
        if (this.attentionBatchesLoaded)
            return;
        this.attentionBatchesLoaded = true;
        if (!this.options.stateDir)
            return;
        try {
            const data = await readJsonFile(`${this.options.stateDir}/attention-batches.json`, { version: 1, batches: [] });
            const now = Date.now();
            for (const batch of data.batches ?? []) {
                if (!batch?.id || !batch.message || !batch.classification)
                    continue;
                if (now - Number(batch.createdAt ?? 0) > 24 * 3600_000)
                    continue;
                this.attentionBatches.set(batch.id, batch);
            }
        }
        catch (error) {
            this.options.logger.warn("failed to load attention batches", {
                error: toErrorMessage(error),
            });
        }
    }
    async flushAttentionBatches() {
        if (!this.options.stateDir)
            return;
        try {
            await writeJsonAtomic(`${this.options.stateDir}/attention-batches.json`, {
                version: 1,
                batches: [...this.attentionBatches.values()],
            });
        }
        catch (error) {
            this.options.logger.warn("failed to persist attention batches", {
                error: toErrorMessage(error),
            });
        }
    }
    async loadFailedBatches() {
        if (this.failedBatchesLoaded)
            return;
        this.failedBatchesLoaded = true;
        if (!this.options.stateDir)
            return;
        try {
            const file = `${this.options.stateDir}/filter-retry.json`;
            const data = await readJsonFile(file, {
                version: 1,
                batches: [],
            });
            const now = Date.now();
            for (const batch of data.batches ?? []) {
                if (!batch?.id || !Array.isArray(batch.messages))
                    continue;
                if (now - Number(batch.createdAt ?? 0) > 3600_000)
                    continue;
                this.failedFilterBatches.set(batch.id, batch);
            }
        }
        catch (error) {
            this.options.logger.warn("failed to load filter retry batches", {
                error: toErrorMessage(error),
            });
        }
    }
    async flushFailedBatches() {
        if (!this.options.stateDir)
            return;
        try {
            await writeJsonAtomic(`${this.options.stateDir}/filter-retry.json`, {
                version: 1,
                batches: [...this.failedFilterBatches.values()],
            });
        }
        catch (error) {
            this.options.logger.warn("failed to persist filter retry batches", {
                error: toErrorMessage(error),
            });
        }
    }
    async rememberFailedBatch(messages, chatId) {
        await this.loadFailedBatches();
        const now = Date.now();
        for (const [key, value] of this.failedFilterBatches) {
            if (now - value.createdAt > 3600_000)
                this.failedFilterBatches.delete(key);
        }
        const id = `filter_${now}_${Math.random().toString(36).slice(2, 8)}`;
        this.failedFilterBatches.set(id, { id, chatId, createdAt: now, messages });
        while (this.failedFilterBatches.size > 10) {
            const oldest = [...this.failedFilterBatches.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
            if (!oldest)
                break;
            this.failedFilterBatches.delete(oldest.id);
        }
        await this.flushFailedBatches();
        return id;
    }
    async retryFilterBatch(id) {
        await this.loadFailedBatches();
        const batch = this.failedFilterBatches.get(id);
        if (!batch)
            return "筛选批次已过期或已操作";
        this.failedFilterBatches.delete(id);
        await this.flushFailedBatches();
        try {
            await this.handlePolledBatchJob(batch.messages, new AbortController().signal);
            return `已重试筛选：${batch.messages.length} 条`;
        }
        catch (error) {
            return `重试失败：${toErrorMessage(error)}`;
        }
    }
    async skipFilterBatch(id) {
        await this.loadFailedBatches();
        const batch = this.failedFilterBatches.get(id);
        if (!batch)
            return "筛选批次已过期或已操作";
        this.failedFilterBatches.delete(id);
        await this.flushFailedBatches();
        for (const message of batch.messages)
            await this.options.markProcessed(message);
        this.options.logger.info("filter batch skipped", {
            batchId: id,
            chatId: batch.chatId,
            count: batch.messages.length,
        });
        return `已跳过本轮：${batch.messages.length} 条（未执行，且不再重试）`;
    }
    async handlePolledBatch(messages) {
        let failed = false;
        const candidates = messages.filter((message) => {
            if (message.senderType !== "user")
                return false;
            if (message.chat.kind !== "group")
                return false;
            if (this.options.config.policy.defaultDenyGroups) {
                if (!this.options.groupIds.has(message.chat.id))
                    return false;
            }
            return true;
        });
        if (candidates.length === 0)
            return;
        for (const message of candidates) {
            if (!this.options.isMention(message))
                continue;
            try {
                await this.options.onMessage(message, true);
            }
            catch (error) {
                failed = true;
                this.options.logger.error("polled mention handling failed", {
                    messageId: message.messageId,
                    error: toErrorMessage(error),
                });
            }
        }
        const ownerId = this.options.ownerOpenId();
        const plain = candidates.filter((message) => !this.options.isMention(message) && message.sender.id !== ownerId);
        if (plain.length === 0)
            return;
        const fresh = plain.filter((message) => {
            const key = `${message.platform}:${message.messageId}`;
            return !this.options.dedup.has(key, message.chat.id) && !this.options.activeMessageIds.has(key);
        });
        if (fresh.length === 0)
            return;
        const perSender = new Map();
        const capped = fresh.filter((message) => {
            const count = (perSender.get(message.sender.id) ?? 0) + 1;
            if (count > this.options.config.botReply.maxMessagesPerSenderPerRun)
                return false;
            perSender.set(message.sender.id, count);
            return true;
        });
        if (capped.length < fresh.length) {
            this.options.logger.warn("per-sender message cap applied", {
                dropped: fresh.length - capped.length,
            });
        }
        for (const message of capped) {
            this.options.activeMessageIds.add(`${message.platform}:${message.messageId}`);
        }
        const chatId = capped[0]?.chat.id ?? "unknown";
        const budget = this.options.config.budget.maxMessagesPerRun;
        const limitedMessages = capped.slice(0, budget);
        if (limitedMessages.length < capped.length) {
            await this.options.sendToApprover(`本轮消息超过预算，仅处理 ${limitedMessages.length}/${capped.length} 条；剩余留待下一轮。`);
            failed = true;
        }
        try {
            await this.options.dispatcher.enqueue({
                id: `scan:${chatId}:${limitedMessages[0]?.messageId ?? Date.now()}`,
                key: `${chatId}:scan`,
                keyConcurrency: this.options.config.concurrency.scanConcurrency,
                priority: 5,
                timeoutMs: this.options.config.concurrency.scanTimeoutMs,
                run: async (signal) => {
                    try {
                        await this.handlePolledBatchJob(limitedMessages, signal);
                    }
                    finally {
                        for (const message of capped) {
                            this.options.activeMessageIds.delete(`${message.platform}:${message.messageId}`);
                        }
                    }
                },
            });
        }
        catch (error) {
            for (const message of capped) {
                this.options.activeMessageIds.delete(`${message.platform}:${message.messageId}`);
            }
            this.options.logger.error("polled batch failed", {
                chatId,
                count: capped.length,
                error: toErrorMessage(error),
            });
            throw error;
        }
        if (failed) {
            throw new Error("polled batch had failed messages; cursor not advanced");
        }
    }
    async skipIrrelevantFile(message, content) {
        const files = (message.attachments ?? []).filter((item) => item.kind === "file");
        if (files.length === 0 || !this.options.isFileRelevant)
            return false;
        for (const file of files) {
            const relevant = this.options.isFileRelevant(message, file.name ?? "", content);
            if (relevant === false) {
                await this.options.markProcessed(message);
                this.options.logger.info("irrelevant file skipped", {
                    messageId: message.messageId,
                    fileName: file.name,
                    chatId: message.chat.id,
                });
                return true;
            }
        }
        return false;
    }
    async enrichFile(message, allowNearDuplicate = false) {
        const files = (message.attachments ?? []).filter((item) => item.kind === "file" && item.key);
        if (files.length === 0 || !this.options.platform.fetchResource) {
            return message;
        }
        const parts = [];
        for (const file of files.slice(0, 2)) {
            try {
                const resource = await this.options.platform.fetchResource(message.messageId, file.key, "file");
                if (resource.data.length > 8 * 1024 * 1024)
                    continue;
                const text = await extractDocumentText(resource.data, resource.mime, file.name);
                if (text)
                    parts.push(`[文件 ${file.name ?? ""}]\n${clip(text, 8000, file.name ?? "文件")}`);
            }
            catch (error) {
                this.options.logger.warn("failed to analyze scanned file", {
                    messageId: message.messageId,
                    error: toErrorMessage(error),
                });
            }
        }
        return parts.length > 0 ? { ...message, text: `${message.text}\n\n${parts.join("\n\n")}` } : message;
    }
    async enrichFiles(messages, allowNearDuplicate = false) {
        return Promise.all(messages.map((message) => this.enrichFile(message, allowNearDuplicate)));
    }
    async rememberAttention(message, classification) {
        await this.loadAttentionBatches();
        const now = Date.now();
        for (const [key, value] of this.attentionBatches) {
            if (now - value.createdAt > 24 * 3600_000)
                this.attentionBatches.delete(key);
        }
        const id = `attention_${now}_${Math.random().toString(36).slice(2, 8)}`;
        this.attentionBatches.set(id, { id, createdAt: now, message, classification });
        while (this.attentionBatches.size > 50) {
            const oldest = [...this.attentionBatches.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
            if (!oldest)
                break;
            this.attentionBatches.delete(oldest.id);
        }
        await this.flushAttentionBatches();
        return id;
    }
    async sendAttentionNotice(message, classification) {
        const id = await this.rememberAttention(message, classification);
        const group = await this.groupLabel(message.chat.id, message.chat.name);
        const sender = await this.resolveSenderLabel(message);
        const text = [
            "群消息需要你关注",
            `群：${group}`,
            `发送人：${sender}`,
            `内容：${truncate(message.text, 200)}`,
            `判断：${classification.reason}`,
            `建议：${suggestedActionLabel(classification.actionability)}`,
        ].join("\n");
        if (!this.options.sendOwnerNotification)
            return this.options.sendToApprover(text);
        const sent = await this.options.sendOwnerNotification({
            title: `群消息需要关注 · ${group}`,
            headerMeta: { right: classification.actionability ?? "关注" },
            sections: [
                {
                    title: sender,
                    meta: formatLocalTime(message.createdAt),
                    detail: [
                        `内容：${truncate(message.text, 300)}`,
                        `判断：${classification.reason}`,
                        `建议：${suggestedActionLabel(classification.actionability)}`,
                    ].join("\n"),
                    ...(message.messageLink
                        ? { link: { label: "查看原消息", url: message.messageLink } }
                        : {}),
                },
            ],
            footer: "建任务后会进入私有分析；也可以仅知会或忽略。",
            actions: [
                { label: "建任务并分析", action: "attention_task", taskId: id, type: "primary" },
                { label: "仅知会", action: "attention_ack", taskId: id },
                { label: "忽略", action: "attention_ignore", taskId: id },
            ],
        });
        return sent ? true : this.options.sendToApprover(text);
    }
    async actOnAttention(id, action) {
        await this.loadAttentionBatches();
        const batch = this.attentionBatches.get(id);
        if (!batch)
            return "关注项已过期或已处理";
        this.attentionBatches.delete(id);
        await this.flushAttentionBatches();
        if (action === "attention_ack")
            return "已仅知会，未建任务";
        if (action === "attention_ignore")
            return "已忽略，未建任务";
        if (action === "attention_task") {
            const task = await this.options.taskService.ensureTask(batch.message, batch.classification, "group_scan", { autoAnalyze: true });
            return task ? `已建任务并开始分析：${task.id}` : "建任务失败";
        }
        return "未知操作";
    }
    async handleGroupScan(message, signal) {
        if (message.sender.id === this.options.ownerOpenId())
            return;
        const enriched = await this.enrichFile(message, true);
        if (await this.skipIrrelevantFile(message, enriched.text))
            return;
        if (this.isImageOnly(enriched)) {
            await this.rememberImageContext(enriched);
            await this.options.markProcessed(message);
            return;
        }
        const addressed = this.addressedContextForRealtime(enriched);
        if (addressed && !this.ownerMentionActive(enriched)) {
            this.options.logger.info("skipped message in addressed context", {
                messageId: message.messageId,
                chatId: message.chat.id,
                contextGroupId: addressed.groupId,
                addressedTo: addressed.addressedTo,
            });
            await this.options.markProcessed(message);
            return;
        }
        const classification = await this.options.intentService.classifyOne(enriched, signal);
        if (!classification?.relevant)
            return;
        if (classification.ownership === "external" &&
            (classification.ownershipConfidence ?? 0) >= 0.6) {
            this.options.logger.info("ignored external ownership", {
                messageId: message.messageId,
                chatId: message.chat.id,
                reason: classification.ownershipReason ?? classification.reason,
            });
            await this.options.markProcessed(message);
            return;
        }
        let handled = false;
        if (classification.actionability === "task" &&
            classification.confidence >= this.options.config.filter.minTaskConfidence) {
            if (this.hasMedia(message)) {
                await this.queueMediaApproval(enriched, classification);
                handled = true;
            }
            else {
                const task = await this.options.taskService.ensureTask(enriched, classification, "group_scan");
                if (task)
                    handled = true;
            }
        }
        else if (classification.ownerAttention) {
            handled = await this.sendAttentionNotice(enriched, classification);
        }
        else {
            handled = true;
        }
        if (handled)
            await this.options.markProcessed(message);
    }
    async handlePolledBatchJob(messages, signal) {
        if (!this.options.filterEnabled) {
            await this.digestWithoutFilter(messages);
            return;
        }
        const enrichedAll = await this.enrichFiles(messages, true);
        const addressedGroups = this.addressedContextGroups(enrichedAll);
        const accepted = [];
        for (const message of enrichedAll) {
            if (await this.skipIrrelevantFile(message, message.text))
                continue;
            if (this.isImageOnly(message)) {
                await this.rememberImageContext(message);
                await this.options.markProcessed(message);
                continue;
            }
            const context = addressedGroups.get(message.messageId);
            if (context && !this.ownerMentionActive(message)) {
                this.options.logger.info("skipped message in addressed context", {
                    messageId: message.messageId,
                    chatId: message.chat.id,
                    contextGroupId: context.groupId,
                    addressedTo: context.addressedTo,
                });
                await this.rememberAddressedContext(message, context);
                await this.options.markProcessed(message);
                continue;
            }
            accepted.push(message);
        }
        if (accepted.length === 0)
            return;
        const enriched = accepted;
        const first = enriched[0];
        const history = first
            ? this.options.chatContext
                .recent(`${first.platform}:${first.chat.id}`, 12)
                .map((item) => ({
                sender: item.senderName ?? item.senderId,
                text: item.text,
                time: item.at,
            }))
            : [];
        const { items, stats } = await this.options.relevance().classify(enriched, signal, history);
        if (stats.totalTokens > this.options.config.budget.maxTokensPerRun) {
            await this.options.sendToApprover(`本轮筛选 token 超预算：${stats.totalTokens}/${this.options.config.budget.maxTokensPerRun}，已停止后续批次。`);
        }
        if (stats.failures > 0) {
            const failed = stats.failedMessageIds;
            const log = this.options.logPath
                ? `日志：${this.options.logPath}`
                : "日志：journalctl -u atme-proxy";
            const failure = {
                kind: (stats.failureKind ?? "unknown"),
                message: stats.lastError ?? "筛选模型失败",
                ...(stats.model ? { model: stats.model } : {}),
                ...(stats.failureTimeoutMs ? { timeoutMs: stats.failureTimeoutMs } : {}),
            };
            const batchId = await this.rememberFailedBatch(enriched, enriched[0]?.chat.id ?? "unknown");
            const group = await this.groupLabel(enriched[0]?.chat.id ?? "unknown", enriched[0]?.chat.name);
            const text = [
                `筛选失败：${failed.length} 条消息未处理，已暂存待重试。`,
                `问题：${describeFilterFailure(failure)}`,
                `模型：${stats.model || "未知"}`,
                `技术原因：${truncate(failure.message, 500)}`,
                log,
                "可直接重试或跳过本轮。",
            ].join("\n");
            const filterChatId = enriched[0]?.chat.id ?? "unknown";
            const lastFailureNotice = this.filterFailureNotifiedAt.get(filterChatId) ?? 0;
            const shouldNotifyFailure = Date.now() - lastFailureNotice >= 10 * 60_000;
            if (shouldNotifyFailure)
                this.filterFailureNotifiedAt.set(filterChatId, Date.now());
            if (this.options.sendOwnerNotification && shouldNotifyFailure) {
                const failedMessages = enriched.filter((message) => failed.includes(message.messageId));
                const failedLabels = await Promise.all(failedMessages.slice(0, 5).map((message) => this.resolveSenderLabel(message)));
                const sections = [
                    {
                        title: "筛选模型失败",
                        meta: failure.kind,
                        detail: [
                            `问题：${describeFilterFailure(failure)}`,
                            `模型：${stats.model || "未知"}`,
                            `技术原因：${truncate(failure.message, 500)}`,
                            log,
                        ].join("\n"),
                    },
                    ...failedMessages.slice(0, 5).map((message, index) => ({
                        title: failedLabels[index] ?? "成员",
                        meta: formatLocalTime(message.createdAt),
                        quote: truncate(message.text.replace(/\s+/g, " "), 180),
                        ...(message.messageLink
                            ? { link: { label: "查看原消息", url: message.messageLink } }
                            : {}),
                    })),
                ];
                const sent = await this.options.sendOwnerNotification({
                    title: `筛选失败 · ${group}`,
                    headerMeta: { right: `${failed.length} 条` },
                    sections,
                    footer: "批次 1 小时内可操作；不会静默丢弃。",
                    actions: [
                        { label: "重试本轮", action: "filter_retry", taskId: batchId, type: "primary" },
                        { label: "跳过本轮", action: "filter_skip", taskId: batchId },
                    ],
                });
                if (!sent)
                    await this.options.sendToApprover(text);
            }
            else if (shouldNotifyFailure) {
                await this.options.sendToApprover(text);
            }
            else {
                this.options.logger.warn("filter failure notice suppressed by cooldown", {
                    chatId: filterChatId,
                    failed: failed.length,
                    error: failure.message,
                });
            }
        }
        const byId = new Map(items.map((item) => [item.messageId, item]));
        const failed = new Set(stats.failedMessageIds);
        for (const message of enriched) {
            if (failed.has(message.messageId))
                continue;
            const item = byId.get(message.messageId);
            if (!item?.relevant) {
                await this.options.markProcessed(message);
                continue;
            }
            this.appendContextForScan(message);
            if (item.ownership === "external" &&
                (item.ownershipConfidence ?? 0) >= 0.6) {
                this.options.logger.info("ignored external ownership", {
                    messageId: message.messageId,
                    chatId: message.chat.id,
                    reason: item.ownershipReason ?? item.reason,
                });
                await this.options.markProcessed(message);
                continue;
            }
            if (item.actionability === "task" &&
                item.confidence >= this.options.config.filter.minTaskConfidence) {
                if (this.hasMedia(message)) {
                    await this.queueMediaApproval(message, item);
                }
                else {
                    await this.options.taskService.ensureTask(message, item, "group_scan");
                }
            }
            await this.options.markProcessed(message);
        }
        if (items.some((item) => item.relevant && item.ownerAttention)) {
            await this.sendOwnerDigest(enriched, items);
        }
        this.options.logger.info("polled batch classified", {
            chatId: enriched[0]?.chat.id,
            messages: stats.messages,
            batches: stats.batches,
            tokens: stats.totalTokens,
            relevant: items.filter((item) => item.relevant).length,
        });
    }
    async runManualDigest(messages, signal) {
        const usable = messages.filter((message) => message.senderType === "user" && message.text.trim().length > 0);
        if (usable.length === 0)
            return 0;
        const enriched = await this.enrichFiles(usable);
        const first = enriched[0];
        const history = first
            ? this.options.chatContext
                .recent(`${first.platform}:${first.chat.id}`, 12)
                .map((item) => ({
                sender: item.senderName ?? item.senderId,
                text: item.text,
                time: item.at,
            }))
            : [];
        const { items } = await this.options.relevance().classify(enriched, signal, history);
        await this.sendOwnerDigest(enriched, items);
        return enriched.length;
    }
    async digestWithoutFilter(messages) {
        const usable = messages.filter((message) => message.senderType === "user" && message.text.trim().length > 0);
        if (usable.length === 0) {
            for (const message of messages)
                await this.options.markProcessed(message);
            return;
        }
        await this.sendOwnerDigest(usable, []);
        for (const message of messages)
            await this.options.markProcessed(message);
    }
    async sendOwnerDigest(messages, items) {
        const byId = new Map(items.map((item) => [item.messageId, item]));
        const lines = [];
        const related = [];
        for (const message of messages) {
            const item = byId.get(message.messageId);
            const external = item?.ownership === "external" && (item.ownershipConfidence ?? 0) >= 0.6;
            if (item?.relevant && !external)
                related.push(message);
        }
        const highlighted = related.length > 0
            ? related
            : items.length === 0
                ? messages.slice(0, 5)
                : [];
        const senderNames = new Map();
        await Promise.all(highlighted.slice(0, 8).map(async (message) => {
            senderNames.set(message.messageId, await this.resolveSenderLabel(message));
        }));
        for (const message of highlighted.slice(0, 8)) {
            const item = byId.get(message.messageId);
            const sender = senderNames.get(message.messageId) ?? "成员";
            const time = formatLocalTime(message.createdAt);
            const reason = item?.reason ? `｜判断：${truncate(item.reason, 80)}` : "";
            const action = item?.actionability ? `｜类型：${item.actionability}` : "";
            lines.push([
                `• ${time} ${sender}${action}${reason}`,
                `  > ${truncate(message.text.replace(/\s+/g, " "), 160)}`,
            ].join("\n"));
        }
        const summary = related.length > 0
            ? `与你相关 ${related.length} 条，共 ${messages.length} 条`
            : `本轮 ${messages.length} 条，未识别出与本群职责强相关的消息`;
        const first = messages[0];
        const group = first
            ? await this.groupLabel(first.chat.id, first.chat.name)
            : "未知群";
        const highlightedMessages = highlighted.slice(0, 8);
        const messageLinks = await Promise.all(highlightedMessages.map((message) => this.resolveMessageLink(message)));
        const firstLink = messageLinks.find((link) => Boolean(link)) ??
            (first ? await this.resolveMessageLink(first) : undefined);
        const attentionIds = await Promise.all(highlightedMessages.map(async (message) => {
            const item = byId.get(message.messageId);
            return item?.ownerAttention ? await this.rememberAttention(message, item) : undefined;
        }));
        const view = {
            title: `群消息分析 · ${group}`,
            subtitle: summary,
            sections: highlightedMessages.map((message, index) => {
                const item = byId.get(message.messageId);
                const link = messageLinks[index];
                const attentionId = attentionIds[index];
                return {
                    title: `${formatLocalTime(message.createdAt)} ${senderNames.get(message.messageId) ?? "成员"}`,
                    ...(item?.actionability ? { meta: item.actionability } : {}),
                    quote: truncate(message.text.replace(/\s+/g, " "), 160),
                    ...(item?.reason ? { detail: `判断：${truncate(item.reason, 80)}` } : {}),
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
    async resolveSenderLabel(message) {
        if (message.sender.displayName)
            return message.sender.displayName;
        try {
            const fetched = await this.options.platform.fetchMessage?.(message.messageId);
            if (fetched?.sender.displayName)
                return fetched.sender.displayName;
        }
        catch {
            // fall through to contact lookup / id
        }
        try {
            const name = await this.options.platform.fetchUserName?.(message.sender.id);
            if (name)
                return name;
        }
        catch {
            // keep id as last resort
        }
        return "成员";
    }
    isImageOnly(message) {
        const images = (message.attachments ?? []).filter((item) => item.kind === "image");
        if (images.length === 0)
            return false;
        const text = message.text
            .replace(/\[图片[^\]]*\]/gu, " ")
            .replace(/\[图片 OCR[^\]]*\][\s\S]*$/u, " ")
            .replace(/\s+/g, "")
            .trim();
        return text.length === 0;
    }
    async rememberImageContext(message) {
        this.options.chatContext.append(`${message.platform}:${message.chat.id}`, {
            messageId: message.messageId,
            senderId: message.sender.id,
            ...(message.sender.displayName ? { senderName: message.sender.displayName } : {}),
            text: message.text,
            at: message.createdAt,
            ...(message.replyToMessageId ? { replyToMessageId: message.replyToMessageId } : {}),
            ...(message.threadId ? { threadId: message.threadId } : {}),
            mentionMe: false,
            mentionBot: false,
            ...(message.attachments ? { attachments: message.attachments } : {}),
            origin: "media_placeholder",
        }, {
            platform: message.platform,
            chatId: message.chat.id,
            ...(message.chat.name ? { chatName: message.chat.name } : {}),
        });
    }
    otherMentionIds(message) {
        const ownerId = this.options.ownerOpenId();
        const botId = this.options.config.platforms.feishu.botOpenId;
        return message.mentions
            .map((mention) => mention.id)
            .filter((id) => id && id !== ownerId && id !== botId);
    }
    ownerMentionActive(message) {
        const ownerId = this.options.ownerOpenId();
        const botId = this.options.config.platforms.feishu.botOpenId;
        const mentionIds = message.mentions.map((mention) => mention.id).filter(Boolean);
        if ((ownerId && mentionIds.includes(ownerId)) ||
            (botId && mentionIds.includes(botId))) {
            return true;
        }
        // An explicit @other means this turn belongs to another person. Do not let
        // recent owner activity in the group turn it into an owner task/notification.
        if (this.otherMentionIds(message).length > 0)
            return false;
        const key = `${message.platform}:${message.chat.id}`;
        const messages = this.options.chatContext.get(key)?.messages ?? [];
        const byId = new Map(messages.map((item) => [item.messageId, item]));
        let current = message.replyToMessageId;
        let depth = 0;
        while (current && depth < 5) {
            const item = byId.get(current);
            if (!item)
                break;
            if (item.mentionMe || item.mentionBot)
                return true;
            current = item.replyToMessageId;
            depth += 1;
        }
        if (message.threadId &&
            messages.some((item) => item.threadId === message.threadId &&
                (item.mentionMe || item.mentionBot))) {
            return true;
        }
        if (!ownerId)
            return false;
        const cutoff = message.createdAt - 15 * 60_000;
        return messages.some((item) => item.senderId === ownerId && item.at >= cutoff);
    }
    addressedContextGroups(messages) {
        const result = new Map();
        const ownerId = this.options.ownerOpenId();
        const botId = this.options.config.platforms.feishu.botOpenId;
        const first = messages[0];
        const previous = first
            ? this.options.chatContext
                .recent(`${first.platform}:${first.chat.id}`, 12)
                .at(-1)
            : undefined;
        let active = previous?.contextGroupId
            ? {
                groupId: previous.contextGroupId,
                addressedTo: previous.addressedTo ?? [],
                messages: [],
            }
            : undefined;
        for (const message of [...messages].sort((a, b) => a.createdAt - b.createdAt)) {
            const ids = message.mentions.map((mention) => mention.id);
            const mentionedOwner = Boolean(ownerId && ids.includes(ownerId));
            const mentionedBot = Boolean(botId && ids.includes(botId));
            if (message.sender.id === ownerId || mentionedOwner || mentionedBot) {
                active = undefined;
                continue;
            }
            const addressedTo = this.otherMentionIds(message);
            if (addressedTo.length > 0) {
                const sameTarget = active?.addressedTo.some((id) => addressedTo.includes(id));
                if (active && sameTarget) {
                    active.addressedTo = [...new Set([...active.addressedTo, ...addressedTo])];
                    active.messages.push(message);
                }
                else {
                    active = {
                        groupId: `mention:${message.messageId}`,
                        addressedTo,
                        messages: [message],
                    };
                }
                result.set(message.messageId, { groupId: active.groupId, addressedTo: active.addressedTo });
                continue;
            }
            if (!active)
                continue;
            active.messages.push(message);
            result.set(message.messageId, { groupId: active.groupId, addressedTo: active.addressedTo });
        }
        return result;
    }
    addressedContextForRealtime(message) {
        if (this.isAddressedToOthers(message)) {
            return {
                groupId: `mention:${message.messageId}`,
                addressedTo: this.otherMentionIds(message),
            };
        }
        const stored = this.options.chatContext
            .get(`${message.platform}:${message.chat.id}`)
            ?.messages.find((item) => item.messageId === message.messageId);
        if (!stored?.contextGroupId)
            return undefined;
        return { groupId: stored.contextGroupId, addressedTo: stored.addressedTo ?? [] };
    }
    async rememberAddressedContext(message, context) {
        this.options.chatContext.append(`${message.platform}:${message.chat.id}`, {
            messageId: message.messageId,
            senderId: message.sender.id,
            ...(message.sender.displayName ? { senderName: message.sender.displayName } : {}),
            text: message.text,
            at: message.createdAt,
            ...(message.replyToMessageId ? { replyToMessageId: message.replyToMessageId } : {}),
            ...(message.threadId ? { threadId: message.threadId } : {}),
            mentionMe: false,
            mentionBot: false,
            ...(context.addressedTo.length > 0 ? { addressedTo: context.addressedTo } : {}),
            contextGroupId: context.groupId,
            ...(message.attachments ? { attachments: message.attachments } : {}),
            origin: "group_all",
        }, {
            platform: message.platform,
            chatId: message.chat.id,
            ...(message.chat.name ? { chatName: message.chat.name } : {}),
        });
    }
    isAddressedToOthers(message) {
        const ownerId = this.options.ownerOpenId();
        const botId = this.options.config.platforms.feishu.botOpenId;
        const ids = message.mentions.map((mention) => mention.id).filter(Boolean);
        return ids.length > 0 && !ids.includes(ownerId ?? "") && !ids.includes(botId ?? "");
    }
    hasMedia(message) {
        return (message.attachments ?? []).some((attachment) => attachment.kind === "image" || attachment.kind === "file");
    }
    async queueMediaApproval(message, classification) {
        const taskHint = classification.task ?? {
            title: truncate(message.text.replace(/\s+/g, " ").trim() || "待分析群媒体", 60),
        };
        await this.options.taskService.ensureTask(message, { ...classification, task: taskHint }, "group_scan", { autoAnalyze: false });
    }
    appendContextForScan(message) {
        if (!this.options.config.context.enabled)
            return;
        if (!this.options.config.context.storeRelevantScan)
            return;
        this.options.chatContext.append(`${message.platform}:${message.chat.id}`, {
            messageId: message.messageId,
            senderId: message.sender.id,
            ...(message.sender.displayName ? { senderName: message.sender.displayName } : {}),
            text: message.text,
            at: message.createdAt,
            ...(message.replyToMessageId ? { replyToMessageId: message.replyToMessageId } : {}),
            ...(message.threadId ? { threadId: message.threadId } : {}),
            mentionMe: false,
            mentionBot: false,
            origin: "scan_relevant",
        }, {
            platform: message.platform,
            chatId: message.chat.id,
            ...(message.chat.name ? { chatName: message.chat.name } : {}),
        });
    }
}
function suggestedActionLabel(actionability) {
    switch (actionability) {
        case "task":
            return "转任务";
        case "question":
            return "可代答";
        case "fyi":
            return "仅知会";
        default:
            return "忽略";
    }
}
function clip(text, max, label) {
    if (text.length <= max)
        return text;
    return `${text.slice(0, max)}\n\n[已截断：${label} 原长 ${text.length} 字符，仅显示前 ${max} 字符]`;
}
//# sourceMappingURL=scan-service.js.map