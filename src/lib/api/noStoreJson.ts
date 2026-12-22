import { NextResponse } from 'next/server';

/** A JSON reply that no browser or proxy keeps. */
export const noStoreJson = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
