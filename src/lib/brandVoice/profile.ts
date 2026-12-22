import { z } from "zod";

function scalarToString(val: unknown, maxLen = 500): string {
  if (val == null) return "";
  if (typeof val === "string") return val.trim().slice(0, maxLen);
  if (typeof val === "number" || typeof val === "boolean") {
    return String(val).trim().slice(0, maxLen);
  }
  if (Array.isArray(val)) {
    return val
      .map((x) => (typeof x === "string" ? x.trim() : String(x).trim()))
      .filter(Boolean)
      .join("; ")
      .slice(0, maxLen);
  }
  return "";
}

function coercedString(max = 500) {
  return z.preprocess(
    (val) => scalarToString(val, max),
    z.string().max(max).default(""),
  );
}

function optionalTrimmedString(max = 500) {
  return z.preprocess(
    (v) => (v == null || v === "" ? undefined : String(v).trim().slice(0, max)),
    z.string().max(max).optional(),
  );
}

function optionalCoercedDate() {
  return z.preprocess(
    (v) => (v == null || v === "" ? undefined : v),
    z.coerce.date().optional(),
  );
}


const stringList = (max: number) =>
  z.preprocess(
    (val) => (Array.isArray(val) ? val.filter((x) => typeof x === "string") : []),
    z.array(z.string()).max(max).default([]),
  );

export const brandMemorySchema = z.object({
  favoritePhrases: stringList(20),
  recurringTopics: stringList(20),
  recurringJokes: stringList(20),
  recurringCTAs: stringList(20),
  recurringEnemies: stringList(20),
  favoriteOpenings: stringList(20),
  favoriteClosings: stringList(20),
  favoriteTransitions: stringList(20),
  recurringOpinions: stringList(20),
  recurringWarnings: stringList(20),
  memoryUpdatedAt: optionalCoercedDate(),
});

export const brandPositioningSchema = z.object({
  primary: coercedString(),
  secondary: optionalTrimmedString(),
});

export const brandAudienceRelationshipSchema = z.object({
  style: coercedString(),
});

export const brandEmotionalBaselineSchema = z.object({
  primary: coercedString(),
  secondary: optionalTrimmedString(),
});

export const brandContradictionsSchema = z.object({
  primaryTrait: coercedString(),
  secondaryTrait: coercedString(),
});

export const brandContrastiveSchema = z.object({
  soundsLike: stringList(10),
  doesNotSoundLike: stringList(10),
});

export const brandColorProfileSchema = z.object({
  dominantColors: stringList(8),
  contrastLevel: coercedString(),
  saturationLevel: coercedString(),
  lightingMood: coercedString(),
});

export const visualPersonalitySchema = z.object({
  visualTone: coercedString(),
  compositionStyle: stringList(10),
  colorProfile: brandColorProfileSchema.default({
    dominantColors: [],
    contrastLevel: "",
    saturationLevel: "",
    lightingMood: "",
  }),
  textureStyle: stringList(10),
  typographyStyle: coercedString(),
  layoutBehavior: stringList(10),
  memeCompatibility: coercedString(),
  visualTaboos: stringList(15),
  visualArchetypes: stringList(10),
  recurringMotifs: stringList(15),
});

export const sharedIdentitySchema = z.object({
  audienceType: coercedString(),
  internetCultureAlignment: coercedString(),
  sophisticationLevel: coercedString(),
  energyProfile: coercedString(),
  trustStyle: coercedString(),
});

export const brandProfileSchema = z.object({
  positioning: brandPositioningSchema.default({ primary: "" }),
  audienceRelationship: brandAudienceRelationshipSchema.default({ style: "" }),
  emotionalBaseline: brandEmotionalBaselineSchema.default({ primary: "" }),
  taboos: stringList(15),
  rhetoricalPatterns: stringList(15),
  contentObjectives: stringList(10),
  contradictions: brandContradictionsSchema.default({
    primaryTrait: "",
    secondaryTrait: "",
  }),
  contrastive: brandContrastiveSchema.default({
    soundsLike: [],
    doesNotSoundLike: [],
  }),
  memory: brandMemorySchema.default({
    favoritePhrases: [],
    recurringTopics: [],
    recurringJokes: [],
    recurringCTAs: [],
    recurringEnemies: [],
  }),
  archetype: coercedString(),
  visualPersonality: visualPersonalitySchema.default({
    visualTone: "",
    compositionStyle: [],
    colorProfile: {
      dominantColors: [],
      contrastLevel: "",
      saturationLevel: "",
      lightingMood: "",
    },
    textureStyle: [],
    typographyStyle: "",
    layoutBehavior: [],
    memeCompatibility: "",
    visualTaboos: [],
    visualArchetypes: [],
    recurringMotifs: [],
  }),
  sharedIdentity: sharedIdentitySchema.default({
    audienceType: "",
    internetCultureAlignment: "",
    sophisticationLevel: "",
    energyProfile: "",
    trustStyle: "",
  }),
  confidence: z.number().min(0).max(1).default(0.5),
  visualConfidence: z.number().min(0).max(1).default(0.5),
  analyzedAt: optionalCoercedDate(),
  corpusHash: optionalTrimmedString(),
});

export type BrandProfile = z.infer<typeof brandProfileSchema>;

