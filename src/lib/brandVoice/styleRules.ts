export type VoicePreferredPhraseLike = {
  phrases: string[];
  url?: string;
  frequency_level?: number;
  allow_ai_variations?: boolean;
};

export const GLOBAL_VOICE_TABOOS = [
  "No emojis",
  "No em dash or en dash punctuation (use commas or periods instead)",
] as const;

export function brandMentionLevelLabel(level: number): string {
  const l = Math.max(0, Math.min(100, Math.round(level)));
  if (l === 0) return "Never";
  if (l <= 25) return "Rare";
  if (l <= 50) return "Sometimes";
  if (l <= 75) return "Often";
  return "Always";
}

export function formatPhraseGroup(phrases: string[]): string {
  const list = phrases.map((p) => p.trim()).filter(Boolean);
  if (!list.length) return "";
  if (list.length === 1) return list[0]!;
  return list.map((p) => `"${p}"`).join(" / ");
}

export function buildBrandMentionPromptLine(brandName: string, level: number): string | null {
  const name = brandName.trim();
  if (!name) return null;

  const l = Math.max(0, Math.min(100, Math.round(level)));
  if (l === 0) {
    return `- Do not mention the brand name "${name}" unless it already appears in the input email`;
  }
  if (l <= 25) {
    return `- Mention "${name}" rarely, only when clearly relevant`;
  }
  if (l <= 50) {
    return `- Mention "${name}" at least once when it fits naturally`;
  }
  if (l <= 75) {
    return `- Mention "${name}" prominently; include it at least once and again in the CTA or closing line when space allows`;
  }
  return `- Always lead with "${name}" and mention the brand at least twice when the post has room`;
}

