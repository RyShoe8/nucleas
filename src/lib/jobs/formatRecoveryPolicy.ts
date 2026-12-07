import type { CostLevel, Selection } from '@/lib/ai/engine/select';

/** Low and Free never start paying for recovery. Medium uses its engine fallback. */
export function formatRecoveryLevel(level: CostLevel): CostLevel {
  return level === 'low' ? 'free' : level;
}

export function formatRecoveryChoice(route: Selection, attempt: number) {
  return attempt > 0 && (route.level === 'medium' || route.level === 'high')
    ? route.fallback ?? route.primary : route.primary;
}
