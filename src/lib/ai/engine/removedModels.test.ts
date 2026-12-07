import { describe, expect, it } from 'vitest';
import { reconcileRemovedModels } from './catalog';

const at = new Date('2026-12-07T00:00:00Z');

describe('reconcileRemovedModels', () => {
  it('keeps a removed model off while the host still lists it', () => {
    const { keep, restored } = reconcileRemovedModels([{ model: 'Qwen/Qwen3-VL-8B-Thinking-FP8', removedAt: at, hostListed: true }], ['Qwen/Qwen3-VL-8B-Thinking-FP8', 'other']);
    expect(restored).toEqual([]);
    expect(keep).toEqual([{ model: 'Qwen/Qwen3-VL-8B-Thinking-FP8', removedAt: at, hostListed: true }]);
  });

  it('remembers when the host stops listing it', () => {
    const { keep, restored } = reconcileRemovedModels([{ model: 'm', removedAt: at, hostListed: true }], ['other']);
    expect(restored).toEqual([]);
    expect(keep[0].hostListed).toBe(false);
  });

  it('brings it back once the host lists it again', () => {
    const { keep, restored } = reconcileRemovedModels([{ model: 'm', removedAt: at, hostListed: false }], ['m']);
    expect(restored).toEqual(['m']);
    expect(keep).toEqual([]);
  });
});
