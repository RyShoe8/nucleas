/**
 * Where video renders and audio generation run. NUCLEAS_VIDEO_WORKER_URL/SECRET point at a second worker
 * that does only media work (started with NUCLEAS_WORKER_ROLE=video), so long renders never hold up
 * browsing and directory submissions on the main browser worker. Without them, media work stays on the
 * browser worker as before. A video URL without its own secret is treated as not configured, so the
 * browser worker's secret is never sent to another host.
 */
export function mediaWorkerConfig(env: Record<string, string | undefined> = process.env): { url: string; secret: string; dedicated: boolean } | null {
  const videoUrl = env.NUCLEAS_VIDEO_WORKER_URL?.trim();
  const url = (videoUrl || env.NUCLEAS_BROWSER_WORKER_URL?.trim())?.replace(/\/+$/, '');
  const secret = (videoUrl ? env.NUCLEAS_VIDEO_WORKER_SECRET : env.NUCLEAS_BROWSER_WORKER_SECRET)?.trim();
  return url && secret ? { url, secret, dedicated: Boolean(videoUrl) } : null;
}
