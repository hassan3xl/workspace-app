export interface SessionUserPayload {
  id: string;
  email?: string | null;
  telegram_id?: number | null;
  telegram_username?: string | null;
  name?: string;
  username?: string;
  roles?: unknown;
  [key: string]: unknown;
}

const FALLBACK_TOKEN_KEY = "ws_fallback_access_token";

export function getFallbackAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(FALLBACK_TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function persistAuthSession(
  user: SessionUserPayload,
  accessToken: string,
  refreshToken?: string | null,
) {
  if (typeof window !== "undefined") {
    try {
      // Fallback for embedded WebViews / iframes (like Telegram Web) that block third-party cookies
      window.sessionStorage.setItem(FALLBACK_TOKEN_KEY, accessToken);
    } catch {
      // Ignore storage errors
    }

    try {
      await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          user: {
            id: user.id,
            name: String(user.name || user.username || user.email || ""),
            email: String(user.email || ""),
            telegram_id: user.telegram_id ?? null,
            telegram_username: user.telegram_username ?? null,
          },
          access: accessToken,
          refresh: refreshToken || "",
        }),
      });
    } catch (err) {
      console.warn("Failed to persist server session cookies:", err);
    }

    const isHttps = window.location.protocol === "https:";
    const cookieOptions = `path=/; max-age=${60 * 60 * 24 * 7}; sameSite=${
      isHttps ? "none; secure" : "lax"
    }`;
    document.cookie = `session_user=${encodeURIComponent(
      JSON.stringify(user),
    )}; ${cookieOptions}`;
    if (user?.roles) {
      document.cookie = `session_roles=${encodeURIComponent(
        JSON.stringify(user.roles),
      )}; ${cookieOptions}`;
    }
  }
}

export async function clearAuthSession() {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(FALLBACK_TOKEN_KEY);
    } catch {
      // Ignore
    }
    try {
      await fetch("/api/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Ignore
    }
    document.cookie = "session_user=; max-age=0; path=/";
    document.cookie = "session_access_token=; max-age=0; path=/";
    document.cookie = "session_refresh_token=; max-age=0; path=/";
  }
}
