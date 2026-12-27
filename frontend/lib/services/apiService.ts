import { toast } from "sonner";
import { extractApiError } from "../utils/api-error";
import { getFallbackAccessToken } from "../utils/session";

export const getBackendErrorMessage = extractApiError;

export const BASE_URL = process.env.NEXT_PUBLIC_API_URL;

function resolveApiUrl(url: string): string {
  const normalized = url.startsWith("/") ? url : `/${url}`;
  if (typeof window !== "undefined") {
    // Route browser requests through same-origin Next.js BFF proxy:
    // eliminates Server Action token round-trips and cross-origin CORS preflights.
    return `/api/proxy${normalized}`;
  }
  return `${BASE_URL}${normalized}`;
}

async function fetchWithCatch(
  url: string,
  options: RequestInit = {},
): Promise<unknown> {
  try {
    const response = await fetch(resolveApiUrl(url), options);

    if (response.status === 204) {
      return { detail: "No Content" };
    }

    let data: unknown = null;
    const contentType = response.headers.get("content-type");

    if (contentType && contentType.includes("application/json")) {
      data = await response.json();
    }

    if (!response.ok) {
      throw {
        status: response.status,
        data: data || { detail: response.statusText },
      };
    }

    return data;
  } catch (error: unknown) {
    const errObj = error as { status?: number };
    const message = extractApiError(error);
    if (errObj?.status !== 401) {
      toast.error(message);
    }
    throw error;
  }
}

function buildAuthHeaders(includeAuth: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (includeAuth) {
    const fallbackToken = getFallbackAccessToken();
    if (fallbackToken) {
      headers.Authorization = `Bearer ${fallbackToken}`;
    }
  }
  return headers;
}

function createRequestOptions(method: string, data?: unknown): RequestInit {
  const headers = buildAuthHeaders(true);
  let body: BodyInit | undefined;

  if (data instanceof FormData) {
    body = data;
  } else if (data !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(data);
  }

  return {
    method,
    credentials: "include",
    headers,
    body,
  };
}

export const apiService = {
  get: async function (url: string): Promise<any> {
    const headers = buildAuthHeaders(true);
    headers["Content-Type"] = "application/json";
    return fetchWithCatch(url, {
      method: "GET",
      credentials: "include",
      headers,
    });
  },

  getWithoutToken: async function (url: string): Promise<any> {
    return fetchWithCatch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
    });
  },

  postWithoutToken: async function (url: string, data: unknown): Promise<any> {
    return fetchWithCatch(url, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(data),
    });
  },

  post: async function (url: string, data?: unknown): Promise<any> {
    return fetchWithCatch(url, createRequestOptions("POST", data));
  },

  put: async function (url: string, data: unknown): Promise<any> {
    return fetchWithCatch(url, createRequestOptions("PUT", data));
  },

  patch: async function (url: string, data: unknown): Promise<any> {
    return fetchWithCatch(url, createRequestOptions("PATCH", data));
  },

  delete: async function (url: string): Promise<any> {
    return fetchWithCatch(url, {
      method: "DELETE",
      credentials: "include",
      headers: buildAuthHeaders(true),
    });
  },
};
