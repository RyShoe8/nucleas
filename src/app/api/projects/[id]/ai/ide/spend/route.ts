import { NextRequest } from 'next/server';
import { requireAiProject } from '@/lib/ai/control/access';
import { aiError } from '@/lib/ai/control/http';
import { loadIdeSpendBundle } from '@/lib/ide/ideSpend';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context) {
  try {
    const projectId = (await context.params).id;
    const access = await requireAiProject(request, projectId, false, true);
    const spend = await loadIdeSpendBundle({
      organizationId: access.organizationId,
      projectId,
    });
    return noStoreJson({
      dailyEstimatedMicros: spend.project?.dailyEstimatedMicros ?? 0,
      monthlyEstimatedMicros: spend.project?.monthlyEstimatedMicros ?? 0,
      orgDailyEstimatedMicros: spend.organization.dailyEstimatedMicros,
      orgMonthlyEstimatedMicros: spend.organization.monthlyEstimatedMicros,
      searchApiEstimatedMicros: spend.searchApi.estimatedMicros,
      searchApiBraveQueries: spend.searchApi.braveQueries,
      searchApiGoogleCseQueries: spend.searchApi.googleCseQueries,
      periodMonth: spend.periodMonth,
      asOf: spend.asOf,
    });
  } catch (error) {
    return aiError(error);
  }
}
