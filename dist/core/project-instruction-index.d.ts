import type { Logger } from "./logger.js";
export interface ProjectInstructionHit {
    project: string;
    kind: "agent" | "memory" | "skill";
    path: string;
    name: string;
    description: string;
    score: number;
}
export declare class ProjectInstructionIndex {
    private readonly logger;
    private entries;
    constructor(logger?: Logger);
    refresh(projects: string[]): Promise<void>;
    search(text: string, limit?: number): ProjectInstructionHit[];
    private addSkills;
    private addFile;
    private describe;
}
