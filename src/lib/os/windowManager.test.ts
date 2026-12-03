import { describe, expect, it } from 'vitest';
import { windowReducer } from './windowManager';

const work = { id: 'w1', moduleId: 'work', x: 0, y: 0, width: 800, height: 600, zIndex: 1, minimized: true, maximized: false, poppedOut: false, payload: { companyId: 'c1', jobId: 'j1' } };

describe('windowReducer FOCUS', () => {
    it('can navigate the focused window to a new payload', () => {
        const next = windowReducer({ windows: [work], activeWindowId: null, nextZIndex: 1 }, { type: 'FOCUS', windowId: 'w1', payload: { view: 'review' } });
        expect(next.windows[0]).toMatchObject({ minimized: false, payload: { view: 'review' } });
        expect(next.activeWindowId).toBe('w1');
    });
    it('keeps the payload when only focusing', () => {
        const next = windowReducer({ windows: [work], activeWindowId: null, nextZIndex: 1 }, { type: 'FOCUS', windowId: 'w1' });
        expect(next.windows[0].payload).toEqual(work.payload);
    });
});
