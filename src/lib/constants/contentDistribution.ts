export const DISTRIBUTION_METHODS = ['X', 'LinkedIn', 'Instagram', 'TikTok', 'Reddit', 'Bluesky', 'Email', 'Facebook', 'YouTube'] as const;

export type DistributionMethod = (typeof DISTRIBUTION_METHODS)[number];

