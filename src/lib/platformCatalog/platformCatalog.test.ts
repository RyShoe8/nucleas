import { describe, expect, it } from 'vitest';
import { buildPlatformCatalogSnapshot, toPublicCatalog } from '@/lib/platformCatalog/buildSnapshot';
import { getStaticSeedSnapshot } from '@/lib/platformCatalog/staticSeedSnapshot';
import { TECH_STACK_CATALOG, TECH_STACK_CATEGORIES } from '@/lib/techStack/catalog';
import { MARKETING_STACK_CATALOG, MARKETING_STACK_CATEGORIES } from '@/lib/marketingStack/catalog';

describe('platform catalog snapshot', () => {
  it('static seed includes expected category and option counts', () => {
    const snap = getStaticSeedSnapshot();
    expect(snap.tech.categorySlugs).toEqual(TECH_STACK_CATEGORIES);
    expect(snap.marketing.categorySlugs).toEqual(MARKETING_STACK_CATEGORIES);
    expect(snap.techOptionsById.size).toBe(TECH_STACK_CATALOG.length);
    expect(snap.marketingOptionsById.size).toBe(MARKETING_STACK_CATALOG.length);
    expect(snap.stacks.map((s) => s.slug)).toEqual(['tech', 'marketing', 'socials']);
  });

  it('public catalog filters inactive categories and options', () => {
    const snap = getStaticSeedSnapshot();
    const categories = [
      ...snap.tech.categories.map((c) => ({ ...c, isActive: c.slug !== 'api' })),
      ...snap.marketing.categories,
    ];
    const options = [
      ...snap.tech.options.map((o) => ({ ...o, isActive: o.optionId !== 'vercel' })),
      ...snap.marketing.options,
    ];
    const modified = buildPlatformCatalogSnapshot(snap.stacks, categories, options);
    const pub = toPublicCatalog(modified);
    expect(pub.tech.categorySlugs).not.toContain('api');
    expect(pub.tech.options.find((o) => o.optionId === 'vercel')).toBeUndefined();
    expect(pub.tech.options.length).toBeGreaterThan(0);
  });
});
