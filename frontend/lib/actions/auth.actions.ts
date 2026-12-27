"use server";

import { cookies } from "next/headers";

interface User {
  id: string;
  name: string;
  email: string;
}

function getCookieFlags(httpOnly: boolean) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly,
    secure: isProd,
    maxAge: 60 * 60 * 24 * 7, // 7 days
    path: "/",
    // SameSite=None over HTTPS allows Telegram Web / Mini App iframe contexts to persist session cookies
    sameSite: (isProd ? "none" : "lax") as "none" | "lax",
  };
}

export async function handleLogin(
  user: User,
  accessToken: string,
  refreshToken: string,
) {
  const cookieStore = await cookies();

  cookieStore.set("session_user", JSON.stringify(user), getCookieFlags(false));
  cookieStore.set("session_access_token", accessToken, getCookieFlags(true));
  if (refreshToken) {
    cookieStore.set("session_refresh_token", refreshToken, getCookieFlags(true));
  }
}

export async function getAccessToken(): Promise<string | null> {
  return (await cookies()).get("session_access_token")?.value || null;
}

export async function getRefreshToken(): Promise<string | null> {
  return (await cookies()).get("session_refresh_token")?.value || null;
}

export async function getSessionUser(): Promise<User | null> {
  const user = (await cookies()).get("session_user")?.value;
  return user ? JSON.parse(user) : null;
}

export async function resetAuthCookies() {
  const cookieStore = await cookies();
  cookieStore.set("session_user", "", { maxAge: 0, path: "/" });
  cookieStore.set("session_access_token", "", { maxAge: 0, path: "/" });
  cookieStore.set("session_refresh_token", "", { maxAge: 0, path: "/" });
}

export async function refreshToken(): Promise<string | null> {
  const cookieStore = await cookies();
  const refreshTokenValue = cookieStore.get("session_refresh_token")?.value;

  if (!refreshTokenValue) {
    await resetAuthCookies();
    return null;
  }

  try {
    const apiBase =
      process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_API_URL;
    const response = await fetch(`${apiBase}/auth/token/refresh/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh: refreshTokenValue }),
    });

    if (!response.ok) {
      await resetAuthCookies();
      return null;
    }

    const data = await response.json();
    const newAccessToken = data.access;
    const newRefreshToken = data.refresh;

    if (newAccessToken) {
      cookieStore.set(
        "session_access_token",
        newAccessToken,
        getCookieFlags(true),
      );
    }
    if (newRefreshToken) {
      cookieStore.set(
        "session_refresh_token",
        newRefreshToken,
        getCookieFlags(true),
      );
    }

    return newAccessToken || null;
  } catch {
    await resetAuthCookies();
    return null;
  }
}
