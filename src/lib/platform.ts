// What kind of device and browser this is. Only used to choose instructions and to know where push can exist; features
// themselves are always detected directly. Pure, so it can be tested with real user agent strings.
export interface Platform {
  os: 'ios' | 'android' | 'desktop';
  tablet: boolean;
  browser: 'safari' | 'chrome' | 'firefox' | 'edge' | 'samsung' | 'other';
  /** opened inside another app (Instagram, Messenger …), which cannot add anything to the Home Screen */
  inApp: boolean;
  /** Safari's major version; Safari 26 moved the Share button into a menu on iPhone */
  safari: number | null;
}

const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Messenger|\bLine\/|MicroMessenger|Snapchat|musical_ly|BytedanceWebview|TikTok|LinkedInApp|Twitter|Pinterest|GSA\/|; wv\)/i;

export function detectPlatform(ua: string, platform = '', touchPoints = 0): Platform {
  const android = /Android/.test(ua);
  // iPadOS presents itself as a Mac; a Mac has no touch screen.
  const ipad = !android && (/iPad/.test(ua) || (platform === 'MacIntel' && touchPoints > 1));
  const ios = !android && (ipad || /iPhone|iPod/.test(ua));
  const browser = /EdgA?\/|EdgiOS/.test(ua) ? 'edge' : /SamsungBrowser/.test(ua) ? 'samsung' : /Firefox\/|FxiOS/.test(ua) ? 'firefox'
    : /CriOS|Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other';
  const version = browser === 'safari' ? Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0) || null : null;
  // On iOS every real browser says "Safari/"; a page inside another app does not. A Home Screen app is not in-app either:
  // callers check isInstalled() first.
  const inApp = IN_APP.test(ua) || (ios && !/Safari\//.test(ua));
  return { os: ios ? 'ios' : android ? 'android' : 'desktop', tablet: ipad || (android && !/Mobile/.test(ua)), browser, inApp, safari: version };
}

export const platform = () => detectPlatform(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);
/** Opened from the Home Screen, not in a browser tab. */
export const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
