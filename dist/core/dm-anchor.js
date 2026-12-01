import { createLogger } from "./logger.js";
import { readJsonFile, toErrorMessage, writeJsonAtomic } from "./util.js";
export class DmAnchorStore {
    file;
    anchors = new Map();
    dirty = false;
    logger;
    constructor(file, logger) {
        this.file = file;
        this.logger = logger ?? createLogger({ scope: "dm-anchor" });
    }
    async load() {
        try {
            const data = await readJsonFile(this.file, { version: 1, anchors: {} });
            for (const [ownerId, anchor] of Object.entries(data.anchors ?? {})) {
                if (!anchor || typeof anchor.text !== "string")
                    continue;
                this.anchors.set(ownerId, { ...anchor, ownerId });
            }
        }
        catch (error) {
            this.logger.warn("failed to load DM anchors", { error: toErrorMessage(error) });
        }
    }
    get(ownerId, maxAgeMs = 4 * 3600_000) {
        const anchor = this.anchors.get(ownerId);
        if (!anchor)
            return undefined;
        if (Date.now() - anchor.updatedAt > maxAgeMs) {
            this.anchors.delete(ownerId);
            this.dirty = true;
            return undefined;
        }
        return anchor;
    }
    set(anchor) {
        this.anchors.set(anchor.ownerId, anchor);
        this.dirty = true;
    }
    clear(ownerId) {
        if (this.anchors.delete(ownerId))
            this.dirty = true;
    }
    async flush() {
        if (!this.dirty)
            return;
        try {
            await writeJsonAtomic(this.file, {
                version: 1,
                anchors: Object.fromEntries(this.anchors),
            });
            this.dirty = false;
        }
        catch (error) {
            this.logger.warn("failed to persist DM anchors", { error: toErrorMessage(error) });
        }
    }
}
//# sourceMappingURL=dm-anchor.js.map