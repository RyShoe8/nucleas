import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { enforceRateLimit, rateLimitKey } from '@/lib/security/rateLimit';
import { connectionReturnPath } from '@/lib/auth/connectionReturn';

function osRewriteResponse(url: URL, request: NextRequest): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nucleas-shell', 'os');
  return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
}

export function middleware(request: NextRequest) {
  const url = request.nextUrl.clone();
  const { pathname } = url;
  const host = request.headers.get('host') || '';
  const isOsHost = host.startsWith('os.');
  const connectionReturn = connectionReturnPath(request.cookies.get('connection-login-return')?.value);
  if ((pathname === '/' || pathname === '/os') && request.cookies.get('session') && connectionReturn) {
    const response = NextResponse.redirect(new URL(connectionReturn, request.url));
    response.cookies.delete('connection-login-return');
    return response;
  }
  if (pathname === '/desktop/connect' || pathname === '/desktop/connection-complete') {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-nucleas-shell', 'minimal');
    return NextResponse.next({ request: { headers: requestHeaders } });
  }
  const desktopReturn = request.cookies.get('desktop-login-return')?.value;
  if ((pathname === '/' || pathname === '/os') && request.cookies.get('session') && desktopReturn && /^[a-f0-9]{64}$/.test(desktopReturn)) {
    const response = NextResponse.redirect(new URL(`/desktop/connect?request=${desktopReturn}`, request.url));
    // The handoff validates this cookie. Its final approval/completion clears it.
    return response;
  }
  // Installers and update metadata must be reachable before a desktop session exists.
  if (pathname === '/desktop/download' || pathname.startsWith('/desktop/releases/windows/')) return NextResponse.next();
  // Self-hosted animation editor and public office art must retain the parent's origin.
  if (pathname.startsWith('/animation-studio/') || pathname.startsWith('/video-studio/') || pathname.startsWith('/ffmpeg/') || pathname.startsWith('/office/')) return NextResponse.next();
  // The main domain is now the OS entry point. Keep API/auth callbacks on their
  // original origin, but send old OS bookmarks to the canonical application.
  if (isOsHost && (pathname === '/' || pathname === '/os' || pathname === '/os/')) {
    url.host = host.replace(/^os\./, '');
    url.pathname = '/';
    return NextResponse.redirect(url);
  }
  if (!isOsHost && pathname === '/') {
    if (!request.cookies.get('session')) return NextResponse.redirect(new URL('/login', request.url));
    url.pathname = '/os';
    return osRewriteResponse(url, request);
  }
  if (!isOsHost && (pathname === '/os' || pathname === '/os/')) {
    url.pathname = '/';
    return NextResponse.redirect(url);
  }
  const isPropertyWorkerCallback = pathname.startsWith('/api/internal/property-overviews/');
  // Per-run bearer tokens are verified in these callbacks; workers have no browser session.
  const isCreativeWorkerCallback = /^\/api\/internal\/(video-renders|audio-generations)\/[a-f0-9]{24}$/.test(pathname);

  // Global API Rate Limiting (Edge Memory)
  if (pathname.startsWith('/api/') && !isPropertyWorkerCallback) {
    const rateLimitResponse = enforceRateLimit({
      key: rateLimitKey(request, 'global-api'),
      limit: 150, // 150 requests
      windowMs: 60 * 1000, // per minute
    });
    if (rateLimitResponse) return rateLimitResponse;
  }

  // Block common WordPress and other CMS probe paths to reduce log noise
  const blockedPaths = [
    '/wp-admin',
    '/wp-login.php',
    '/wp-content',
    '/wp-includes',
    '/administrator',
    '/phpmyadmin',
    '/.env',
    '/.git',
  ];

  if (blockedPaths.some((path) => pathname.startsWith(path))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Allow access to sitemap and robots files (must be first)
  if (pathname === '/sitemap.xml' || pathname === '/robots.txt') {
    return NextResponse.next();
  }
  if (pathname === '/nucleas-os.webmanifest' || pathname === '/os-sw.js' || pathname.startsWith('/icons/') || pathname.startsWith('/fonts/')) return NextResponse.next();
  if (['/login', '/register', '/verify-email', '/pending-approval', '/setup-organization'].includes(pathname)) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-nucleas-shell', 'minimal');
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const sharedPrefixes = ['/api', '/_next', '/login', '/register', '/images', '/uploads', '/icons'];
  const isOsSharedRoute =
    isOsHost &&
    (pathname === '/favicon.ico' ||
      pathname === '/nucleas-os.webmanifest' ||
      pathname === '/os-sw.js' ||
      sharedPrefixes.some((p) => pathname.startsWith(p)));

  // PWA assets on os.* must be public (Chrome installability probe has no session)
  if (isOsSharedRoute) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-nucleas-shell', 'os');
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  // Allow access to auth pages, setup page, admin page, public pages, and API routes
  if (
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/invitations/') ||
    pathname.startsWith('/api/public/') ||
    pathname.startsWith('/api/contact') ||
    pathname.startsWith('/api/sales-calls') ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/register') ||
    pathname.startsWith('/verify-email') ||
    pathname.startsWith('/pending-approval') ||
    pathname === '/setup-organization' ||
    pathname === '/about' ||
    pathname === '/contact' ||
    pathname === '/pricing' ||
    pathname === '/book-call' ||
    pathname === '/terms' ||
    pathname === '/privacy' ||
    pathname.startsWith('/blog') ||
    pathname.startsWith('/tools')
  ) {
    if (isOsHost) {
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set('x-nucleas-shell', 'os');
      return NextResponse.next({ request: { headers: requestHeaders } });
    }
    return NextResponse.next();
  }

  // Cron routes authenticate via CRON_SECRET in the route handler, not session cookies
  // Temporary pinned-recipient provisioning verifies a purpose-bound HMAC in its handler.
  if (pathname === '/api/internal/research-worker/provision') return NextResponse.next();
  if (pathname.startsWith('/api/cron/')) {
    return NextResponse.next();
  }

  // The VPS worker authenticates these long-running crawl callbacks with its dedicated bearer token.
  if (isPropertyWorkerCallback || isCreativeWorkerCallback) {
    return NextResponse.next();
  }

  // Stripe webhooks authenticate via signature verification in the route handler
  if (pathname.startsWith('/api/webhooks/')) {
    return NextResponse.next();
  }

  // Check for session cookie
  // Publisher reporting verifies its own narrowly scoped bearer credential.
  if (pathname === '/api/external/v1/analytics') return NextResponse.next();
  // These entry points handle browser login themselves and still enforce manager access.
  if (pathname === '/api/os/integrations/google/start' || pathname === '/api/os/integrations/facebook/start' || pathname === '/api/os/content/gmail/start' || pathname === '/api/os/mail/google/start') return NextResponse.next();
  const session = request.cookies.get('session');

  // If no session and trying to access protected route, redirect to login
  if (!session && !pathname.startsWith('/api/auth') && !pathname.startsWith('/api/invitations/') && !pathname.startsWith('/api/public/')) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // IDE: keep Navigation, drop marketing Footer (single viewport, no double scroll).
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/os/') && !pathname.startsWith('/icons/') && !pathname.startsWith('/fonts/') && !pathname.startsWith('/images/') && !pathname.startsWith('/uploads/') && !/\.[a-z0-9]+$/i.test(pathname) && !pathname.startsWith('/recording/') && !pathname.startsWith('/recordings/')) {
    url.pathname = '/';
    if (pathname.startsWith('/admin/ai')) url.searchParams.set('open', 'ai-budgets');
    return NextResponse.redirect(url);
  }
  if (pathname.startsWith('/os/')) return osRewriteResponse(url, request);
  if (pathname === '/ide' || pathname.startsWith('/ide/')) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-nucleas-shell', 'ide');
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  // Recording controls popout: minimal chrome-free shell (authenticated)
  if (pathname.startsWith('/recording/controls')) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-nucleas-shell', 'minimal');
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  if (isOsHost) {
    // Keep the legacy AI settings link inside OS rather than crossing domains and losing its session.
    if (pathname === '/admin/ai' || pathname === '/admin/ai/') {
      url.pathname = '/';
      url.search = '?open=ai-budgets';
      return NextResponse.redirect(url);
    }
    // OS shell home
    if (pathname === '/') {
      url.pathname = '/os';
      return osRewriteResponse(url, request);
    }

    // Explicit /os/* routes (Phase 1: /os only)
    if (pathname.startsWith('/os')) {
      return osRewriteResponse(url, request);
    }

    // Classic app paths on os.* → main domain (e.g. os.nucleas.app/blog → nucleas.app/blog)
    const classicHost = host.replace(/^os\./, '');
    const classicUrl = new URL(`${pathname}${url.search}`, `${url.protocol}//${classicHost}`);
    return NextResponse.redirect(classicUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - uploads (uploaded user files)
     * - images (static images)
     * - sitemap.xml (sitemap file)
     * - robots.txt (robots file)
     */
    '/((?!_next/static|_next/image|favicon.ico|uploads|images|sitemap.xml|robots.txt).*)',
  ],
};
