/** An error whose message is safe to show to the user. */
export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class ProviderError extends AppError {
  provider: string;
  upstreamStatus: number;
  constructor(provider: string, upstreamStatus: number, detail: string) {
    const message =
      upstreamStatus === 429
        ? `${provider} rate limit reached. Wait a minute and try again.`
        : upstreamStatus === 401 || upstreamStatus === 403
          ? `${provider} refused the request. Its API key or quota needs checking.`
          : `${provider} is not responding properly. Try again shortly.`;
    super(upstreamStatus === 429 ? 429 : 502, message);
    this.provider = provider;
    this.upstreamStatus = upstreamStatus;
    this.cause = detail.slice(0, 500);
  }
}

export function requireKey(name: string): string {
  const value = process.env[name];
  if (!value) throw new AppError(503, `The server is missing ${name}. See .env.example.`);
  return value;
}

/** JSON request with a timeout and one retry on network errors and 5xx. */
export async function callJson<T>(provider: string, url: string, init: RequestInit, timeoutMs = 20_000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let detail = "";
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return (await res.json()) as T;
      status = res.status;
      detail = await res.text();
    } catch (e) {
      detail = String(e);
    }
    if (attempt === 0 && (status === 0 || status >= 500)) continue;
    throw new ProviderError(provider, status, detail);
  }
}

export function log(event: string, data: Record<string, unknown>) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
}

export function errorResponse(route: string, e: unknown): Response {
  const known = e instanceof AppError;
  log("error", {
    route,
    message: e instanceof Error ? e.message : String(e),
    cause: e instanceof Error && e.cause ? String(e.cause) : undefined,
    upstream: e instanceof ProviderError ? e.upstreamStatus : undefined,
  });
  return Response.json(
    { error: known ? e.message : "Something went wrong on the server. Try again." },
    { status: known ? e.status : 500 },
  );
}

const WORKSPACE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function checkWorkspace(value: unknown): string {
  if (typeof value !== "string" || !WORKSPACE.test(value)) throw new AppError(400, "Invalid workspace id.");
  return value;
}

/** The built-in library that every question also searches, if one is set. */
export function libraryWorkspace(): string | null {
  const id = process.env.DEFAULT_WORKSPACE?.trim();
  if (!id) return null;
  if (!WORKSPACE.test(id)) throw new AppError(503, "DEFAULT_WORKSPACE on the server is not a valid workspace id.");
  return id;
}

// Best effort: the counters live in one server instance and reset with it.
const hits = new Map<string, number[]>();
export function rateLimit(req: Request, route: string, perMinute: number) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const key = `${route}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= perMinute) throw new AppError(429, "Too many requests. Wait a minute and try again.");
  recent.push(now);
  if (hits.size > 5_000) hits.clear();
  hits.set(key, recent);
}
