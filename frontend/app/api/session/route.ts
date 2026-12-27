import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

function cookieOptions(httpOnly: boolean) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly,
    secure: isProd,
    maxAge: 60 * 60 * 24 * 7, // 7 days
    path: "/",
    sameSite: (isProd ? "none" : "lax") as "none" | "lax",
  };
}

export async function GET() {
  const cookieStore = await cookies();
  const rawUser = cookieStore.get("session_user")?.value;
  let user = null;
  if (rawUser) {
    try {
      user = JSON.parse(rawUser);
    } catch {
      user = null;
    }
  }
  const hasToken = Boolean(cookieStore.get("session_access_token")?.value);
  return NextResponse.json({ user, authenticated: hasToken });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, access, refresh } = body || {};

    if (!access) {
      return NextResponse.json({ error: "access token required" }, { status: 400 });
    }

    const res = NextResponse.json({ ok: true });
    if (user) {
      res.cookies.set("session_user", JSON.stringify(user), cookieOptions(false));
    }
    res.cookies.set("session_access_token", access, cookieOptions(true));
    if (refresh) {
      res.cookies.set("session_refresh_token", refresh, cookieOptions(true));
    }
    return res;
  } catch {
    return NextResponse.json({ error: "Invalid session payload" }, { status: 400 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set("session_user", "", { maxAge: 0, path: "/" });
  res.cookies.set("session_access_token", "", { maxAge: 0, path: "/" });
  res.cookies.set("session_refresh_token", "", { maxAge: 0, path: "/" });
  return res;
}
