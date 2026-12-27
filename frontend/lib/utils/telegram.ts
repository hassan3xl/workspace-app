/**
 * Helpers for detecting Telegram Mini App context and extracting signed initData
 * without redirecting out to external browsers (oauth.telegram.org).
 */
export function getTelegramWebAppInitData(): string {
  if (typeof window === "undefined") return "";

  const webAppInitData = window.Telegram?.WebApp?.initData;
  if (webAppInitData && webAppInitData.trim().length > 0) {
    return webAppInitData.trim();
  }

  // Fallback: Telegram injects tgWebAppData into the URL hash before SDK initialization
  try {
    const hash = window.location.hash;
    if (hash && hash.includes("tgWebAppData=")) {
      const params = new URLSearchParams(hash.replace(/^#/, ""));
      const raw = params.get("tgWebAppData");
      if (raw && raw.trim().length > 0) {
        return raw.trim();
      }
    }
  } catch {
    // Ignore malformed hash
  }

  return "";
}

export function isTelegramWebView(): boolean {
  if (typeof window === "undefined") return false;
  if (getTelegramWebAppInitData()) return true;
  if (window.Telegram?.WebApp && window.Telegram.WebApp.platform && window.Telegram.WebApp.platform !== "unknown") {
    return true;
  }
  return /Telegram/i.test(navigator.userAgent || "");
}
