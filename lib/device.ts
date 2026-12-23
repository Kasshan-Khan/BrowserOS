// Turns a browser's User-Agent into something a person recognises in the list
// of signed-in devices. Only for display: anyone can send any User-Agent.

// The first match wins: most browsers also name the ones they are based on
const BROWSERS: Array<[RegExp, string]> = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\bOPR\/|\bOpera\b/, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
  [/\bChrome\/|\bCriOS\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];

const SYSTEMS: Array<[RegExp, string]> = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bMac OS X\b|\bMacintosh\b/, 'Mac'],
  [/\bLinux\b/, 'Linux'],
];

const find = (list: Array<[RegExp, string]>, ua: string) => list.find(([re]) => re.test(ua))?.[1];

export function describeDevice(userAgent: string | null | undefined): { name: string; isPhone: boolean } {
  const ua = userAgent ?? '';
  const browser = find(BROWSERS, ua);
  const system = find(SYSTEMS, ua);
  const name = browser && system ? `${browser} on ${system}` : browser ?? system ?? 'Unknown device';
  return { name, isPhone: system === 'iPhone' || /\bAndroid\b.*\bMobile\b/.test(ua) };
}
