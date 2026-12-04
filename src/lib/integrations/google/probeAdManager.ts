import { Types } from 'mongoose';
import { IntegrationConnection } from '@/lib/models/Integration';
import { MetricSyncState } from '@/lib/models/Metric';

/** Called after setup completes. Reports remain company/site scoped and failures stay visible in sync status. */
export async function probeAdManager(organizationId: Types.ObjectId, companyId: string): Promise<void> {
    const scope = { organizationId, companyId: new Types.ObjectId(companyId) };
    const connected = await IntegrationConnection.findOne({ ...scope, provider: 'admanager', status: 'connected' }).select('sites').lean();
    if (!connected?.sites?.length) return;
    await MetricSyncState.updateOne(scope, { $pull: { backfilledCapabilities: { $in: ['ads.adx.revenue.read', 'ads.gam.adsense.revenue.read'] } }, $unset: { lastRunAt: '' } });
    const { runCompanySync } = await import('@/lib/metrics/sync');
    await runCompanySync({ _id: scope.companyId, organizationId }, { force: true });
}
