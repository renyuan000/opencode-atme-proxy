import type { IncomingMessage, PrefilterLayer, PrefilterResult } from "./types.js";

export interface PrefilterContext {
  ownerId?: string;
  botId?: string;
  ownerKeywords?: string[];
  coreProjects?: string[];
  referenceProjects?: string[];
  ownerDirection?: string;
}

function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop()?.replace(/\.git$/, "") ?? path;
}

function matches(text: string, terms: string[]): string[] {
  return [
    ...new Set(
      terms.filter((term) => {
        if (!term) return false;
        const value = term.toLowerCase();
        if (!/^[a-z0-9_-]+$/.test(value)) return text.includes(value);
        const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(^|[^a-z0-9_])${escaped}([^a-z0-9_]|$)`).test(text);
      }),
    ),
  ];
}

export function prefilterMessage(
  message: IncomingMessage,
  context: PrefilterContext = {},
): PrefilterResult {
  const text = message.text.toLowerCase();
  const mentionIds = new Set(message.mentions.map((mention) => mention.id));
  const mentionedOwner = Boolean(context.ownerId && mentionIds.has(context.ownerId));
  const mentionedBot = Boolean(context.botId && mentionIds.has(context.botId));
  const addressedToOther =
    message.mentions.length > 0 && !mentionedOwner && !mentionedBot;

  const projectTerms = [
    ...(context.coreProjects ?? []).map(basename),
    ...(context.referenceProjects ?? []).map(basename),
  ];
  const ownerTerms = context.ownerKeywords ?? [];
  const coreHits = matches(text, [...projectTerms, ...ownerTerms]);

  let score = 0;
  if (coreHits.length > 0) score += Math.min(3, coreHits.length);
  if (mentionedOwner || mentionedBot) score += 2;
  if (addressedToOther) score -= 3;

  const reasons: string[] = [];
  if (addressedToOther) reasons.push("只 @ 了别人");
  if (mentionedOwner || mentionedBot) reasons.push("@ 了我/机器人");
  if (coreHits.length > 0) reasons.push(`命中项目/职责词：${coreHits.slice(0, 4).join("、")}`);

  const layerHints: PrefilterLayer[] = [];
  return {
    score,
    reasons,
    layerHints,
    addressedToOther,
    mentionedOwner,
    mentionedBot,
    coreHits,
    externalHits: [],
    protocolHits: [],
    performanceHit: false,
    kafkaHit: false,
    strongExternal: false,
  };
}
