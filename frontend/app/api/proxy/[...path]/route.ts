import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

const BACKEND_API_URL = (
  process.env.BACKEND_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://localhost:8000/api"
).replace(/\/+$/, "");

function cookieOptions(httpOnly: boolean) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly,
    secure: isProd,
    maxAge: 60 * 60 * 24 * 7,
    path: "/",
    sameSite: (isProd ? "none" : "lax") as "none" | "lax",
  };
}

function buildTargetUrl(pathSegments: string[], search: string): string {
  const joined = pathSegments.join("/");
  // Django endpoints expect trailing slashes before query strings (especially on POST/PUT/PATCH)
  const normalizedPath = joined.endsWith("/") ? joined : `${joined}/`;
  return `${BACKEND_API_URL}/${normalizedPath}${search}`;
}

async function tryRefreshTokens(refreshToken: string | undefined) {
  if (!refreshToken) return null;
  try {
    const resp = await fetch(`${BACKEND_API_URL}/auth/token/refresh/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh: refreshToken }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data?.access) return null;
    return {
      access: String(data.access),
      refresh: data.refresh ? String(data.refresh) : undefined,
    };
  } catch {
    return null;
  }
}

async function forwardRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const targetUrl = buildTargetUrl(path, req.nextUrl.search);

  const cookieStore = await cookies();
  const cookieAccess = cookieStore.get("session_access_token")?.value;
  const cookieRefresh = cookieStore.get("session_refresh_token")?.value;

  const headers = new Headers();
  const accept = req.headers.get("accept");
  if (accept) headers.set("accept", accept);

  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  const workspaceId = req.headers.get("x-workspace-id");
  if (workspaceId) headers.set("x-workspace-id", workspaceId);

  const incomingAuth = req.headers.get("authorization");
  if (cookieAccess) {
    headers.set("authorization", `Bearer ${cookieAccess}`);
  } else if (incomingAuth && !incomingAuth.includes("null")) {
    headers.set("authorization", incomingAuth);
  }

  let bodyBuffer: ArrayBuffer | undefined;
  if (!["GET", "HEAD"].includes(req.method)) {
    bodyBuffer = await req.arrayBuffer();
  }

  const doFetch = (reqHeaders: Headers) =>
    fetch(targetUrl, {
      method: req.method,
      headers: reqHeaders,
      body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
    });

  let backendResp: Response;
  try {
    backendResp = await doFetch(headers);
  } catch (err) {
    return NextResponse.json(
      {
        error: "Could not reach backend API server.",
        detail: err instanceof Error ? err.message : "Backend unreachable",
      },
      { status: 502 },
    );
  }
  let refreshedTokens: { access: string; refresh?: string } | null = null;

  if (backendResp.status === 401 && cookieRefresh) {
    refreshedTokens = await tryRefreshTokens(cookieRefresh);
    if (refreshedTokens) {
      const retryHeaders = new Headers(headers);
      retryHeaders.set("authorization", `Bearer ${refreshedTokens.access}`);
      backendResp = await doFetch(retryHeaders);
    }
  }

  if (backendResp.status === 204) {
    const res204 = new NextResponse(null, { status: 204 });
    if (refreshedTokens) {
      res204.cookies.set("session_access_token", refreshedTokens.access, cookieOptions(true));
      if (refreshedTokens.refresh) {
        res204.cookies.set("session_refresh_token", refreshedTokens.refresh, cookieOptions(true));
      }
    }
    return res204;
  }

  const respBody = await backendResp.arrayBuffer();
  const respHeaders = new Headers();
  const respContentType = backendResp.headers.get("content-type");
  if (respContentType) respHeaders.set("content-type", respContentType);
  const contentDisposition = backendResp.headers.get("content-disposition");
  if (contentDisposition) respHeaders.set("content-disposition", contentDisposition);

  const nextResp = new NextResponse(respBody, {
    status: backendResp.status,
    headers: respHeaders,
  });

  if (refreshedTokens) {
    nextResp.cookies.set("session_access_token", refreshedTokens.access, cookieOptions(true));
    if (refreshedTokens.refresh) {
      nextResp.cookies.set("session_refresh_token", refreshedTokens.refresh, cookieOptions(true));
    }
  } else if (backendResp.status === 401 && cookieRefresh) {
    nextResp.cookies.set("session_user", "", { maxAge: 0, path: "/" });
    nextResp.cookies.set("session_access_token", "", { maxAge: 0, path: "/" });
    nextResp.cookies.set("session_refresh_token", "", { maxAge: 0, path: "/" });
  }

  return nextResp;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return forwardRequest(req, context);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return forwardRequest(req, context);
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return forwardRequest(req, context);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return forwardRequest(req, context);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return forwardRequest(req, context);
}
