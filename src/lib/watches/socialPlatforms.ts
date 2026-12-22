/** Where a post can go, with each platform's length limit and writing rules. Ported from Content Intelligence. */
export const SOCIAL_PLATFORM_IDS = [
  "twitter",
  "threads",
  "bluesky",
  "instagram",
  "facebook",
  "linkedin",
  "tiktok",
  "youtube",
  "pinterest",
  "reddit",
] as const;

export type SocialPlatformId = (typeof SOCIAL_PLATFORM_IDS)[number];

export type SocialPlatformDef = {
  id: SocialPlatformId;
  label: string;
  maxChars: number;
  promptRules: string;
};

export const SOCIAL_PLATFORMS: SocialPlatformDef[] = [
  {
    id: "twitter",
    label: "X (Twitter)",
    maxChars: 280,
    promptRules: "Plain text only. Hashtags sparingly (0–2). No markdown.",
  },
  {
    id: "threads",
    label: "Threads",
    maxChars: 500,
    promptRules: "Conversational tone. Minimal hashtags. No markdown.",
  },
  {
    id: "bluesky",
    label: "Bluesky",
    maxChars: 300,
    promptRules: "Short, plain text. No markdown.",
  },
  {
    id: "instagram",
    label: "Instagram",
    maxChars: 2200,
    promptRules: "Caption style. Hashtags optional (max ~10). No markdown.",
  },
  {
    id: "facebook",
    label: "Facebook",
    maxChars: 1250,
    promptRules: "Engaging post length. Links OK when provided in input. No markdown.",
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    maxChars: 3000,
    promptRules: "Professional tone. No excessive hashtags. No markdown.",
  },
  {
    id: "tiktok",
    label: "TikTok",
    maxChars: 2200,
    promptRules: "Caption with a strong hook. Hashtags common but not excessive. No markdown.",
  },
  {
    id: "youtube",
    label: "YouTube",
    maxChars: 500,
    promptRules: "Community or video description style. Concise. No markdown.",
  },
  {
    id: "pinterest",
    label: "Pinterest",
    maxChars: 500,
    promptRules: "Pin description with keywords. Inspirational tone. No markdown.",
  },
  {
    id: "reddit",
    label: "Reddit",
    maxChars: 40000,
    promptRules:
      "Community tone. Strong first line. Concise post body. Avoid spammy or ALL CAPS clickbait. Plain text only.",
  },
];

const PLATFORM_BY_ID = new Map(SOCIAL_PLATFORMS.map((p) => [p.id, p]));

export function getSocialPlatform(id: SocialPlatformId): SocialPlatformDef {
  return PLATFORM_BY_ID.get(id)!;
}

export function truncateForPlatform(text: string, platformId: SocialPlatformId): string {
  const max = getSocialPlatform(platformId).maxChars;
  const t = text.trim();
  if (t.length <= max) return t;
  if (max <= 3) return t.slice(0, max);
  return `${t.slice(0, max - 1)}…`;
}
