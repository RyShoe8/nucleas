import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { getBillingContext } from '../../context';
import { validObjectId } from '../../utils/validObjectId';

export type IdParams = { params: Promise<{ id: string }> };

/** The reply to send when the caller is not a platform admin, else null. */
export async function requireAdmin(): Promise<Response | null> {
  const session = await getBillingContext().auth.getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return getBillingContext().auth.requirePlatformAdmin();
}

/** The route's id for an admin, or the reply to send instead. */
export async function adminId({ params }: IdParams): Promise<string | Response> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  return validObjectId(id) ? id : NextResponse.json({ error: 'Invalid id' }, { status: 400 });
}

/** The checked JSON body, or the reply to send instead. */
export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T> | Response> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
}

export const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
