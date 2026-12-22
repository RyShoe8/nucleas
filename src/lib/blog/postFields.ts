import BlogPost from '@/lib/models/BlogPost';

/** A slug no other post uses, adding -1, -2 and so on when it is taken. */
export async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
  const slug = base || 'post';
  let n = 0;
  while (true) {
    const candidate = n === 0 ? slug : `${slug}-${n}`;
    const query: Record<string, unknown> = { slug: candidate };
    if (excludeId) query._id = { $ne: excludeId };
    const existing = await BlogPost.findOne(query).select('_id').lean();
    if (!existing) return candidate;
    n += 1;
  }
}

export function parseTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean);
}
