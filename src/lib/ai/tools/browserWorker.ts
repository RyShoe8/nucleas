/** Where the browser worker runs and the secret it expects, or null when it is not set up (or not over HTTPS). */
export function browserWorker(): { url: string; secret: string } | null {
  const url = process.env.NUCLEAS_BROWSER_WORKER_URL?.trim().replace(/\/+$/, '') ?? '';
  const secret = process.env.NUCLEAS_BROWSER_WORKER_SECRET?.trim() ?? '';
  return url.startsWith('https://') && secret.length >= 16 ? { url, secret } : null;
}

export const isBrowserWorkerConfigured = () => browserWorker() !== null;
