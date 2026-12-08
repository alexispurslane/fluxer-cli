// Authenticated HTTP access to the Fluxer API as the desktop user. This module
// owns the URL layout, the Authorization header, waiting out rate limits and
// turning error responses into FluxerApiError.
import type { Session } from "./session";

export type QueryValue = string | number | boolean | undefined;

export interface RequestOptions {
  /** Query parameters. Undefined values are left out. */
  query?: Record<string, QueryValue>;
  /** A JSON body. */
  body?: unknown;
}

/** Authenticated access to the Fluxer HTTP API as the desktop user. */
export interface FluxerApi {
  /**
   * Sends `method` to `path` (below `/v1`, such as `/users/@me`) as the
   * desktop user, and returns the parsed JSON body, or undefined for an empty
   * response.
   *
   * A 429 response is retried after its `retry_after` time, up to three
   * times, when that time is at most ten seconds. Any other non-2xx response
   * throws `FluxerApiError`.
   */
  request<T = unknown>(method: "GET" | "POST", path: string, options?: RequestOptions): Promise<T>;
}

/** Fluxer refused a request. `code` is Fluxer's error code, or `HTTP_<status>` when the body has none. */
export class FluxerApiError extends Error {
  override name = "FluxerApiError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const USER_AGENT = "fluxer-cli/0.1.0";
const MAX_RETRIES = 3;
const MAX_WAIT_SECONDS = 10;

/** `getSession` runs before every request, so the token is always the desktop app's current one. */
export function createFluxerApi(getSession: () => Session): FluxerApi {
  return {
    async request<T>(method: "GET" | "POST", path: string, options: RequestOptions = {}): Promise<T> {
      for (let attempt = 0; ; attempt++) {
        const response = await send(getSession(), method, path, options);
        if (response.ok) {
          const text = await response.text();
          return (text ? JSON.parse(text) : undefined) as T;
        }
        const error = await errorBody(response);
        if (response.status === 429) {
          const wait = retryAfterSeconds(error, response);
          if (attempt < MAX_RETRIES && wait <= MAX_WAIT_SECONDS) {
            await Bun.sleep(wait * 1000);
            continue;
          }
          throw new FluxerApiError(429, error.code ?? "RATE_LIMITED", `Fluxer rate limit: retry after ${wait} s.`);
        }
        throw toApiError(response, error);
      }
    },
  };
}

function send(session: Session, method: string, path: string, options: RequestOptions): Promise<Response> {
  const url = new URL(`${session.apiBase}/v1${path}`);
  for (const [name, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  const headers: Record<string, string> = {
    Authorization: session.token,
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  return fetch(url, { method, headers, body });
}

// The fields of Fluxer's error response (and its 429 variant) that this module reads.
interface ErrorBody {
  code?: string;
  message?: string;
  retry_after?: number;
}

async function errorBody(response: Response): Promise<ErrorBody> {
  try {
    const parsed: unknown = await response.json();
    return parsed !== null && typeof parsed === "object" ? (parsed as ErrorBody) : {};
  } catch {
    return {};
  }
}

// The body's retry_after is exact. The Retry-After header is rounded up to whole seconds.
function retryAfterSeconds(error: ErrorBody, response: Response): number {
  if (typeof error.retry_after === "number") return error.retry_after;
  const header = Number(response.headers.get("Retry-After"));
  return Number.isFinite(header) && header > 0 ? header : 1;
}

function toApiError(response: Response, error: ErrorBody): FluxerApiError {
  const code = error.code ?? `HTTP_${response.status}`;
  const detail = error.message ?? response.statusText;
  if (response.status === 401) {
    return new FluxerApiError(
      401,
      code,
      `Fluxer rejected the desktop session token (${detail}). Open the Fluxer desktop app and sign in again.`,
    );
  }
  return new FluxerApiError(response.status, code, `Fluxer API error ${response.status} ${code}: ${detail}`);
}
