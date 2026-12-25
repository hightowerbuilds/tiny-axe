// Chrome on iPhone opens addresses that swap http(s) for its own scheme.
// https://developer.chrome.com/docs/ios/links
export function chromeUrl(url: string) {
  return url.replace(/^http(s?):/i, (_, secure: string) => 'googlechrome' + (secure ? 's' : '') + ':');
}
