'use client';

import { useEffect } from 'react';
import { AHREFS_ANALYTICS_KEY } from '@/lib/analytics/analyticsConfig';
import { hasAnalyticsConsent, onAnalyticsConsentChange } from '@/lib/analytics/cookieScriptConsent';

const AHREFS_SRC = 'https://analytics.ahrefs.com/analytics.js';

/**
 * Loads Ahrefs analytics once performance consent is given.
 * The script is added to <head> outside React's tree on purpose: a consent-gated
 * placeholder rendered by React gets replaced by Cookie-Script, and React then
 * crashes with "removeChild ... not a child of this node" on the next render.
 */
export default function AhrefsAnalytics() {
  useEffect(() => {
    const load = (granted: boolean) => {
      if (!granted || document.querySelector(`script[src="${AHREFS_SRC}"]`)) return;
      const script = document.createElement('script');
      script.src = AHREFS_SRC;
      script.async = true;
      script.dataset.key = AHREFS_ANALYTICS_KEY;
      document.head.appendChild(script);
    };
    load(hasAnalyticsConsent());
    return onAnalyticsConsentChange(load);
  }, []);
  return null;
}
