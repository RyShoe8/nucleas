import { expect, it } from 'vitest';
import { libraryAsset } from './library';
it('keeps file bytes out of listings, bounds previews, and preserves the real editor link', () => {
    const base = { _id: 'asset', name: 'Reference', type: 'file' };
    const file = libraryAsset({ ...base, fileUrl: 'data:application/pdf;base64,TEST' });
    expect(file).toMatchObject({ id: 'asset', hasFile: true }); expect(file.url).toBeUndefined();
    expect(JSON.stringify(file)).not.toContain('base64');
    const text = libraryAsset({ ...base, textContent: 'a'.repeat(40000) });
    expect(text.text).toHaveLength(30000); expect(text.textTruncated).toBe(true); expect(text.hasFile).toBe(true);
    const url = '/api/os/animation-projects?companyId=c&id=project';
    expect(libraryAsset({ ...base, url, fileUrl: 'data:image/png;base64,TEST' }).url).toBe(url);
    expect(libraryAsset({ ...base, url: 'https://example.com/design' }).hasFile).toBe(false);
});
