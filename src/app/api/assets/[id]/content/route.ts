import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import Asset from '@/lib/models/Asset';
import User from '@/lib/models/User';
import { requireAuth } from '@/lib/auth/middleware';
import { isValidObjectId } from '@/lib/utils/security';
import { getOrganizationUserIds } from '@/lib/utils/apiHelpers';
import {
  buildAssetAccessScope,
  canAccessAsset,
  getAssetSessionContext,
} from '@/lib/assets/assetAccess';

/** Authorized image preview or attachment download; file bytes stay out of library listings. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    await connectDB();
    const { id } = await params;
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid asset ID' }, { status: 400 });
    }

    const ctx = await getAssetSessionContext(session.userId);
    if (ctx instanceof NextResponse) return ctx;

    const user = await User.findById(session.userId);
    if (!user?.organizationId) {
      return NextResponse.json({ error: 'User or organization not found' }, { status: 404 });
    }

    const orgUserIds = await getOrganizationUserIds(session.userId, user.organizationId);
    const asset = await Asset.findOne({ _id: id, userId: { $in: orgUserIds } })
      .select('name textContent url fileUrl type userId linkedClientId linkedProjectId linkedProjectTaskId linkedProjectTaskIndex linkedContentItemId')
      .lean();
    if (!asset) {
      return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
    }

    if (!ctx.isManagerOrAdmin) {
      const scope = await buildAssetAccessScope(ctx);
      if (!canAccessAsset(ctx, asset, scope)) {
        return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
      }
    }

    const source = (asset.fileUrl || asset.url || '').trim();
    if (request.nextUrl.searchParams.get('download') === '1') {
      const stored = source.match(/^data:([a-zA-Z0-9.+/-]+);base64,([\s\S]+)$/);
      const bytes = stored ? Buffer.from(stored[2]!, 'base64') : asset.textContent ? Buffer.from(asset.textContent, 'utf8') : null;
      if (bytes) {
        const mime = stored?.[1] ?? 'text/plain; charset=utf-8';
        const extension = ({ 'application/pdf': '.pdf', 'text/plain': '.txt', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' } as Record<string, string>)[mime.split(';')[0]!] ?? '';
        const name = (asset.name || 'asset').replace(/[\x00-\x1f\x7f\/\\]/g, '_');
        const filename = name.includes('.') ? name : name + extension;
        return new NextResponse(bytes, { headers: {
          'Content-Type': mime, 'Content-Length': String(bytes.byteLength),
          'Content-Disposition': `attachment; filename="download${extension}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        } });
      }
    }
    if (!source) {
      return NextResponse.json({ error: 'Asset has no stored content.' }, { status: 404 });
    }

    if (source.startsWith('data:image/')) {
      const match = source.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
      if (!match) {
        return NextResponse.json({ error: 'Invalid stored image.' }, { status: 500 });
      }
      const mime = match[1]!;
      const buffer = Buffer.from(match[2]!, 'base64');
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': 'private, max-age=3600',
          'Content-Length': String(buffer.byteLength),
        },
      });
    }

    if (source.startsWith('https://')) {
      return NextResponse.redirect(source, 302);
    }

    return NextResponse.json({ error: 'Unsupported asset image source.' }, { status: 415 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
