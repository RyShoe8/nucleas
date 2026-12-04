/** Readiness must not advertise a consumer that cannot read work or decrypt model credentials. */
export function missingWorkerConfiguration(env: Readonly<Record<string, string | undefined>>): string[] {
  const missing = ['NUCLEAS_REDIS_URL', 'MONGODB_URI', 'CRON_SECRET', 'NEXTAUTH_SECRET'].filter(key => !env[key]?.trim());
  return missing;
}
