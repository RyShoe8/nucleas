import { describe, expect, it } from 'vitest';
import { isLowBalance, parseAccountBalance } from './balanceApi';
describe('provider account balances', () => {
  it('uses the OpenRouter wallet, never the key spending allowance', () => {
    expect(parseAccountBalance('openrouter', { data: { total_credits: 50, total_usage: 12.25, limit_remaining: 999 } }, 'USD')).toBe(37750000);
    expect(() => parseAccountBalance('openrouter', { data: { limit_remaining: 10 } }, 'USD')).toThrow();
  });
  it('preserves currency and negative balances; rejects missing or invalid amounts', () => {
    const body = { balance_infos: [{ currency: 'CNY', total_balance: '50' }, { currency: 'USD', total_balance: '-0.25' }] };
    expect(parseAccountBalance('deepseek', body, 'USD')).toBe(-250000);
    expect(() => parseAccountBalance('deepseek', body, 'EUR')).toThrow();
    expect(() => parseAccountBalance('openrouter', { data: { total_credits: 'NaN', total_usage: 0 } }, 'USD')).toThrow();
  });
  it('never alerts on unset thresholds, unknown or stale balances; includes zero', () => {
    const now = new Date();
    expect(isLowBalance(0, null, now)).toBe(false);
    expect(isLowBalance(null, 100, now)).toBe(false);
    expect(isLowBalance(0, 100, new Date(+now - 86400001), now)).toBe(false);
    expect(isLowBalance(0, 0, now)).toBe(true);
    expect(isLowBalance(101, 100, now)).toBe(false);
  });
});
