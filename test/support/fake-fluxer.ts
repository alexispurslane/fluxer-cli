// Test utility: a local HTTP server that stands in for a Fluxer instance.
// It records every request and answers from per-test routes.
import type { Server } from "bun";

export interface RecordedRequest {
  method: string;
  /** The URL path, such as /api/v1/users/@me. */
  path: string;
  query: URLSearchParams;
  headers: Headers;
  /** The parsed JSON body, or undefined when the request had none. */
  body: unknown;
}

type Handler = (request: RecordedRequest) => Response | Promise<Response>;

export interface FakeFluxer {
  /** The API base URL, as the desktop store records it (no /v1). */
  apiBase: string;
  requests: RecordedRequest[];
  /** Answers `method` on `path` (below the API base, such as /v1/users/@me) with `handler`. */
  route(method: string, path: string, handler: Handler): void;
  stop(): void;
}

export function startFakeFluxer(): FakeFluxer {
  const routes = new Map<string, Handler>();
  const requests: RecordedRequest[] = [];
  const server: Server<undefined> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(raw) {
      const url = new URL(raw.url);
      const text = await raw.text();
      const recorded: RecordedRequest = {
        method: raw.method,
        path: url.pathname,
        query: url.searchParams,
        headers: raw.headers,
        body: text ? JSON.parse(text) : undefined,
      };
      requests.push(recorded);
      const handler = routes.get(`${raw.method} ${url.pathname}`);
      if (!handler) {
        return Response.json({ code: "NOT_FOUND", message: "Unknown route" }, { status: 404 });
      }
      return handler(recorded);
    },
  });
  const apiBase = `http://127.0.0.1:${server.port}/api`;
  return {
    apiBase,
    requests,
    route(method, path, handler) {
      routes.set(`${method} /api${path}`, handler);
    },
    stop() {
      server.stop(true);
    },
  };
}

/** A Fluxer rate-limit response, as documented in topics/rate-limits. */
export function rateLimited(retryAfterSeconds: number): Response {
  return Response.json(
    { code: "RATE_LIMITED", message: "You're being rate limited.", global: false, retry_after: retryAfterSeconds },
    { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))) } },
  );
}
