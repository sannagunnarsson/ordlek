// Which installation steps a device gets, from real user agent strings, and what the installable app declares.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectPlatform } from '../../src/lib/platform.ts';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphone26: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  iosInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 335.0.0.0',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  androidFacebook: 'Mozilla/5.0 (Linux; Android 14; SM-S911B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.0;]',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
};

describe('detectPlatform', () => {
  it('phones, tablets and computers', () => {
    expect(detectPlatform(UA.iphone)).toEqual({ os: 'ios', tablet: false, browser: 'safari', inApp: false, safari: 17 });
    expect(detectPlatform(UA.iphone26).safari).toBe(26);
    expect(detectPlatform(UA.mac, 'MacIntel', 5)).toMatchObject({ os: 'ios', tablet: true, inApp: false }); // iPad
    expect(detectPlatform(UA.mac, 'MacIntel', 0).os).toBe('desktop');
    expect(detectPlatform(UA.android)).toMatchObject({ os: 'android', browser: 'chrome', inApp: false });
    expect(detectPlatform(UA.samsung).browser).toBe('samsung');
    expect(detectPlatform(UA.androidFirefox)).toMatchObject({ os: 'android', browser: 'firefox', inApp: false });
    expect(detectPlatform(UA.windows, 'Win32', 10)).toMatchObject({ os: 'desktop', browser: 'edge' });
  });
  it('recognises a page opened inside another app', () => {
    expect(detectPlatform(UA.iosInstagram)).toMatchObject({ os: 'ios', inApp: true });
    expect(detectPlatform(UA.androidFacebook)).toMatchObject({ os: 'android', inApp: true });
    expect(detectPlatform(UA.iosChrome)).toMatchObject({ os: 'ios', browser: 'chrome', inApp: false });
  });
});

describe('the installable app', () => {
  const m = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  it('has an identity, a start page and a standalone window', () => {
    // The id equals what browsers derived before it was written out, so an installed Ordlek stays the same app.
    expect(m).toMatchObject({ id: '/today', name: 'Ordlek', short_name: 'Ordlek', start_url: '/today', scope: '/', display: 'standalone' });
  });
  it('has every icon it names, in the size it says, plain and maskable', () => {
    for (const i of m.icons) {
      const file = `public${i.src}`;
      expect(existsSync(file), file).toBe(true);
      if (i.type === 'image/png') { const b = readFileSync(file); expect(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, file).toBe(i.sizes); }
    }
    for (const purpose of ['any', 'maskable']) expect(m.icons.filter((i: any) => i.purpose === purpose).map((i: any) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    const apple = readFileSync('public/icons/apple-touch-icon.png');
    expect([apple.readUInt32BE(16), apple.readUInt32BE(20), apple[25]]).toEqual([180, 180, 2]); // colour type 2: no transparency
    expect(readFileSync('index.html', 'utf8')).toContain('/icons/apple-touch-icon.png');
  });
});

describe('the browser is never asked without a button press', () => {
  it('permission is requested in one place, and that function is only called from click handlers', () => {
    const src = (f: string) => readFileSync(f, 'utf8');
    expect(src('src/lib/push.ts').match(/requestPermission\(/g)).toHaveLength(1);
    for (const f of ['src/lib/reminders.ts', 'src/lib/notifications.tsx', 'src/lib/pwa.ts', 'src/main.tsx', 'src/App.tsx']) expect(src(f), f).not.toMatch(/requestPermission|enablePush/);
    for (const f of ['src/components/Install.tsx', 'src/components/NotificationSettings.tsx']) for (const effect of src(f).match(/useEffect\([^\n]*/g) ?? []) expect(effect).not.toContain('enablePush');
  });
});
