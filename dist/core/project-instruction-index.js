import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createLogger } from "./logger.js";
import { toErrorMessage } from "./util.js";
const SKILL_DIRS = [".opencode/skills", ".claude/skills", ".agents/skills"];
export class ProjectInstructionIndex {
    logger;
    entries = [];
    constructor(logger) {
        this.logger = logger ?? createLogger({ scope: "instruction-index" });
    }
    async refresh(projects) {
        const next = new Map();
        const globalDir = process.env.OPENCODE_CONFIG_DIR ?? join(homedir(), ".config/opencode");
        const globalFiles = [
            join(globalDir, "AGENTS.md"),
            join(globalDir, "MEMORY.md"),
            join(homedir(), ".claude", "CLAUDE.md"),
        ];
        for (const file of globalFiles) {
            await this.addFile(next, { project: "global", kind: file.endsWith("MEMORY.md") ? "memory" : "agent", path: file });
        }
        for (const project of [...new Set(projects)]) {
            for (const name of ["AGENTS.md", "CLAUDE.md", "MEMORY.md"]) {
                await this.addFile(next, {
                    project,
                    kind: name === "MEMORY.md" ? "memory" : "agent",
                    path: join(project, name),
                });
            }
            for (const relative of SKILL_DIRS) {
                await this.addSkills(next, project, join(project, relative));
            }
        }
        this.entries = [...next.values()];
        this.logger.info("project instruction index refreshed", {
            entries: this.entries.length,
            projects: projects.length,
        });
    }
    search(text, limit = 5) {
        const haystack = text.toLowerCase();
        return this.entries
            .map((entry) => {
            const target = `${entry.project} ${entry.name} ${entry.path} ${entry.description}`.toLowerCase();
            let score = 0;
            for (const token of haystack.split(/[^\p{L}\p{N}_./-]+/u)) {
                if (token.length < 2)
                    continue;
                if (target.includes(token))
                    score += Math.min(5, token.length);
            }
            return { ...entry, score };
        })
            .filter((entry) => entry.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, limit);
    }
    async addSkills(target, project, dir) {
        let entries = [];
        try {
            entries = await readdir(dir);
        }
        catch {
            return;
        }
        for (const name of entries) {
            if (!/^[A-Za-z0-9._-]+$/.test(name))
                continue;
            await this.addFile(target, {
                project,
                kind: "skill",
                path: join(dir, name, "SKILL.md"),
            });
        }
    }
    async addFile(target, input) {
        try {
            const info = await stat(input.path);
            if (!info.isFile() || info.size === 0 || info.size > 512_000)
                return;
            const text = await readFile(input.path, "utf8");
            const description = this.describe(input.kind, text);
            target.set(input.path, {
                ...input,
                name: basename(input.path, ".md"),
                description,
            });
        }
        catch (error) {
            if (error.code !== "ENOENT") {
                this.logger.warn("failed to index instruction file", {
                    path: input.path,
                    error: toErrorMessage(error),
                });
            }
        }
    }
    describe(kind, text) {
        if (kind === "skill") {
            const front = text.match(/^---\s*([\s\S]*?)\s*---/);
            const source = front?.[1] ?? text.slice(0, 1200);
            const name = source.match(/^name:\s*(.+)$/m)?.[1]?.trim();
            const description = source.match(/^description:\s*(.+)$/m)?.[1]?.trim();
            return [name, description].filter(Boolean).join("：").slice(0, 300);
        }
        return text
            .replace(/^#.*$/gm, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 300);
    }
}
//# sourceMappingURL=project-instruction-index.js.map