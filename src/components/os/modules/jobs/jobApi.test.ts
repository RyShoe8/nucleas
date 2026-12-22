import { afterEach, expect, it, vi } from 'vitest';
import { confirmPosted, postJobAction, savePostCopy } from './jobApi';

afterEach(() => vi.unstubAllGlobals());

it('verifies the edited title and body after a lost save response without sending the edit twice', async () => {
    const job = { publishing: { ready: [{ id: 'post', title: 'New title', body: 'Updated text' }] } };
    const request = vi.fn().mockRejectedValueOnce(new Error('Timeout')).mockResolvedValueOnce(Response.json({ job }));
    vi.stubGlobal('fetch', request);
    expect(await savePostCopy('job', 'post', 'Updated text', 'New title')).toEqual({ job });
    expect(request.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual(['POST', 'GET']);
});

it('does not report success when a different delivery matches or the title stayed stale', async () => {
    const job = { publishing: { ready: [{ id: 'other', title: 'New', body: 'Updated' }, { id: 'post', title: 'Old', body: 'Updated' }] } };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ job })));
    expect((await savePostCopy('job', 'post', 'Updated', 'New')).error).toContain('Could not verify');
});

it('accepts a matching receipt without waiting for a full job refresh', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ postedId: 'post' }));
    vi.stubGlobal('fetch', request);
    await expect(confirmPosted('job', 'post', '', vi.fn())).resolves.toEqual({});
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({ deliveryId: 'post', receiptOnly: true });
});

it.each(['post', 'other'])('checks the exact delivery after timeout with history containing %s', async id => {
    const job = { id: 'job', publishing: { recent: [{ id, status: 'posted' }] } };
    const request = vi.fn().mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'))
        .mockResolvedValueOnce(Response.json({ job }));
    vi.stubGlobal('fetch', request);
    const checking = vi.fn();
    const result = await confirmPosted('job', 'post', '', checking);
    expect(checking).toHaveBeenCalledOnce();
    expect(request.mock.calls.map(([url, init]) => [url, init.method ?? 'GET'])).toEqual([
        ['/api/os/jobs/job', 'POST'], ['/api/os/jobs/job?deliveryId=post', 'GET'],
    ]);
    if (id === 'post') expect(result.job).toEqual(job);
    else expect(result.error).toContain('Could not confirm');
});

it('does not call work that outlasted the network a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 524 })));
    const { error } = await postJobAction('job', { action: 'refill_post' });
    expect(error).toContain('may still finish');
    expect(error).not.toContain('524');
});

it('shows validation errors without a second request', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ error: 'Invalid link' }, { status: 400 }));
    vi.stubGlobal('fetch', request);
    expect(await confirmPosted('job', 'post', 'invalid', vi.fn())).toEqual({ error: 'Invalid link' });
    expect(request).toHaveBeenCalledOnce();
});
