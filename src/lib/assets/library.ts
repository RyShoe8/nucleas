/** Never send embedded file bytes in a company library listing. */
export function libraryAsset(asset: { _id: unknown; name: string; type: string; fileUrl?: string; url?: string; description?: string; textContent?: string; updatedAt?: Date }) {
    const source = asset.fileUrl || asset.url || '';
    return {
        id: String(asset._id), name: asset.name, type: asset.type,
        url: asset.url?.startsWith('/api/os/animation-projects?') ? asset.url : source.startsWith('data:') ? undefined : source,
        hasFile: source.startsWith('data:') || Boolean(asset.textContent),
        description: asset.description, text: asset.textContent?.slice(0, 30_000),
        textTruncated: (asset.textContent?.length ?? 0) > 30_000, updatedAt: asset.updatedAt,
    };
}
