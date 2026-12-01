import { createLogger } from "./logger.js";
import type { Logger } from "./logger.js";
import { readJsonFile, toErrorMessage, writeJsonAtomic } from "./util.js";

export interface DmAnchor {
  ownerId: string;
  dmChatId?: string;
  botMessageId?: string;
  taskId?: string;
  groupChatId?: string;
  groupName?: string;
  text: string;
  updatedAt: number;
}

interface DmAnchorFile {
  version: 1;
  anchors: Record<string, DmAnchor>;
}

export class DmAnchorStore {
  private anchors = new Map<string, DmAnchor>();
  private dirty = false;
  private readonly logger: Logger;

  constructor(
    private readonly file: string,
    logger?: Logger,
  ) {
    this.logger = logger ?? createLogger({ scope: "dm-anchor" });
  }

  async load(): Promise<void> {
    try {
      const data = await readJsonFile<DmAnchorFile>(this.file, { version: 1, anchors: {} });
      for (const [ownerId, anchor] of Object.entries(data.anchors ?? {})) {
        if (!anchor || typeof anchor.text !== "string") continue;
        this.anchors.set(ownerId, { ...anchor, ownerId });
      }
    } catch (error) {
      this.logger.warn("failed to load DM anchors", { error: toErrorMessage(error) });
    }
  }

  get(ownerId: string, maxAgeMs = 4 * 3600_000): DmAnchor | undefined {
    const anchor = this.anchors.get(ownerId);
    if (!anchor) return undefined;
    if (Date.now() - anchor.updatedAt > maxAgeMs) {
      this.anchors.delete(ownerId);
      this.dirty = true;
      return undefined;
    }
    return anchor;
  }

  set(anchor: DmAnchor): void {
    this.anchors.set(anchor.ownerId, anchor);
    this.dirty = true;
  }

  clear(ownerId: string): void {
    if (this.anchors.delete(ownerId)) this.dirty = true;
  }

  async flush(): Promise<void> {
    if (!this.dirty) return;
    try {
      await writeJsonAtomic(this.file, {
        version: 1,
        anchors: Object.fromEntries(this.anchors),
      } satisfies DmAnchorFile);
      this.dirty = false;
    } catch (error) {
      this.logger.warn("failed to persist DM anchors", { error: toErrorMessage(error) });
    }
  }
}
