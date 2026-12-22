import { MetadataRoute } from 'next';
import { getSiteBaseUrl } from '@/lib/utils/appBaseUrl';

/** App/authenticated areas — not marketing. Everything else is crawlable. */
const DISALLOW_PATHS = [
  '/api/',
  '/admin',
  '/setup-organization',
  '/billing',
  '/uploads/',
  '/os',
  '/recording/',
] as const;

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getSiteBaseUrl();

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [...DISALLOW_PATHS],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
