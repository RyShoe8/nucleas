import { BLOG_PATH } from '@/lib/blog/blogConstants';
import { getSiteBaseUrl } from '@/lib/utils/appBaseUrl';

export function getBlogIndexUrl(): string {
  return `${getSiteBaseUrl()}${BLOG_PATH}`;
}

export function getBlogPostUrl(slug: string): string {
  return `${getSiteBaseUrl()}${BLOG_PATH}/${slug}`;
}

export function toAbsoluteAssetUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getSiteBaseUrl()}${normalized}`;
}
