import type { AppConfig } from "./config.js";
import type { ScopedGroupKnowledge } from "./group-knowledge.js";
import type { Logger } from "./logger.js";
import type { TaskStore } from "./task-store.js";
export interface GroupKnowledgeServiceOptions {
    config: AppConfig;
    tasks: TaskStore;
    groupKnowledge: ScopedGroupKnowledge;
    logger: Logger;
}
export declare class GroupKnowledgeService {
    private readonly options;
    constructor(options: GroupKnowledgeServiceOptions);
    refreshAll(): Promise<void>;
}
