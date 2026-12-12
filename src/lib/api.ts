export interface ApiErrorPayload {
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export class ApiError extends Error {
  status: number;
  payload: ApiErrorPayload;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload?.message || payload?.error || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

export async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  timeout = 8000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new ApiError(
        response.status,
        (data && typeof data === "object" ? data : {}) as ApiErrorPayload,
      );
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export function adminGet<T>(path: string): Promise<T> {
  return requestJson<T>(`/admin-api${path}`, { cache: "no-store" } as RequestInit);
}

export function adminSend<T>(
  path: string,
  method: "POST" | "PUT" | "DELETE" = "POST",
  body?: unknown,
): Promise<T> {
  return requestJson<T>(`/admin-api${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.payload?.message || error.payload?.error || error.message;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError") return "Превышено время ожидания";
    return error.message;
  }
  return "Неизвестная ошибка";
}
