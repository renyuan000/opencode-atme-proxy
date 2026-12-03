import { join } from "node:path";
import type { GroupStateLayout } from "./group-state.js";
import type { Logger } from "./logger.js";
import { createLogger } from "./logger.js";
import { readJsonFile, toErrorMessage, writeJsonAtomic } from "./util.js";

export interface RollingContext {
  version: 1;
  chatId: string;
  summary: string;
  decisions: string[];
  openItems: string[];
  coversFrom: number;
  coversTo: number;
  sourceMessageIds: string[];
  updatedAt: number;
}

interface RollingContextFile {
  version: 1;
  context: RollingContext;
}

export class RollingContextStore {
  private readonly logger: Logger;
  private current?: RollingContext;

  constructor(
    private readonly file: string,
    private readonly chatId: string,
    logger?: Logger,
  ) {
    this.logger = logger ?? createLogger({ scope: "rolling-context" });
  }

  async load(): Promise<void> {
    try {
      const data = await readJsonFile<RollingContextFile | undefined>(this.file, undefined);
      if (data?.context && typeof data.context.summary === "string") {
        this.current = data.context;
      }
    } catch (error) {
      this.logger.warn("failed to load rolling context", {
        chatId: this.chatId,
        error: toErrorMessage(error),
      });
    }
  }

  get(): RollingContext | undefined {
    return this.current;
  }

  async set(context: RollingContext): Promise<void> {
    this.current = context;
    await writeJsonAtomic(this.file, { version: 1, context } satisfies RollingContextFile);
  }

  async invalidateSource(messageId: string): Promise<boolean> {
    if (!this.current?.sourceMessageIds.includes(messageId)) return false;
    this.current = {
      ...this.current,
      summary: "",
      decisions: [],
      openItems: [],
      sourceMessageIds: this.current.sourceMessageIds.filter((id) => id !== messageId),
      updatedAt: Date.now(),
    };
    await writeJsonAtomic(this.file, { version: 1, context: this.current } satisfies RollingContextFile);
    return true;
  }
}

export class ScopedRollingContext {
  private readonly stores = new Map<string, RollingContextStore>();
  private readonly logger: Logger;

  constructor(
    private readonly layout: GroupStateLayout,
    logger?: Logger,
  ) {
    this.logger = logger ?? createLogger({ scope: "rolling-context" });
  }

  async load(): Promise<void> {
    for (const info of this.layout.all()) {
      await this.forChat(info.chatId).load();
    }
  }

  forChat(chatId: string): RollingContextStore {
    const existing = this.stores.get(chatId);
    if (existing) return existing;
    const store = new RollingContextStore(
      join(this.layout.dirFor(chatId), "rolling-context.json"),
      chatId,
      this.logger.child(chatId),
    );
    this.stores.set(chatId, store);
    return store;
  }
}
