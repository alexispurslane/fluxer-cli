// Authenticated HTTP access to the Fluxer API as the desktop user. This module
// owns the URL layout, the Authorization header, waiting out rate limits and
// turning error responses into FluxerApiError.
import type { Session } from "./session";

export type QueryValue = string | number | boolean | undefined;

/**
 * Authenticated access to the Fluxer HTTP API as the desktop user.
 *
 * Both methods take a `path` below `/v1`, such as `/users/@me`, and return
 * the parsed JSON body, or undefined for an empty response. A 429 response is
 * retried after its `retry_after` time, up to three times, when that time is
 * at most ten seconds. Any other non-2xx response throws `FluxerApiError`.
 */
export interface FluxerApi {
  /** Sends a GET. Undefined query values are left out. */
  get<T = unknown>(path: string, query?: Record<string, QueryValue>): Promise<T>;
  /** Sends a POST with `body` as JSON. */
  post<T = unknown>(path: string, body: unknown): Promise<T>;
}

/** Fluxer refused a request. `code` is Fluxer's error code, or `HTTP_<status>` when the body has none. */
export class FluxerApiError extends Error {
  // Stryker disable next-line StringLiteral: no code reads the error name, and run() prints only the message.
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

/** Waits `seconds` before a rate-limited request goes again. */
export type Wait = (seconds: number) => Promise<void>;

const sleep: Wait = (seconds) => Bun.sleep(seconds * 1000);

/**
 * `getSession` runs before every request, so the token is always the desktop
 * app's current one. `wait` is the pause before a retry. Tests pass one that
 * records the pause instead of sleeping.
 */
export function createFluxerApi(getSession: () => Session, wait: Wait = sleep): FluxerApi {
  const context = { getSession, wait };
  return {
    get(path, query = {}) {
      return request(context, path, (url) => {
        for (const [name, value] of Object.entries(query)) {
          if (value !== undefined) url.searchParams.set(name, String(value));
        }
        // Stryker disable next-line StringLiteral,ObjectLiteral: fetch sends GET with no extra headers when the method or headers are empty or missing.
        return { method: "GET", headers: {} };
      });
    },
    post(path, body) {
      return request(context, path, () => ({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }));
    },
  };
}

interface Prepared {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

async function request<T>(
  { getSession, wait }: { getSession: () => Session; wait: Wait },
  path: string,
  prepare: (url: URL) => Prepared,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const session = getSession();
    const url = new URL(`${session.apiBase}/v1${path}`);
    const { method, headers, body } = prepare(url);
    const response = await fetch(url, {
      method,
      headers: { ...headers, Authorization: session.token, "User-Agent": USER_AGENT },
      body,
    });
    if (response.ok) {
      const text = await response.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
    const error = await errorBody(response);
    if (response.status === 429) {
      const seconds = retryAfterSeconds(error, response);
      if (attempt < MAX_RETRIES && seconds <= MAX_WAIT_SECONDS) {
        await wait(seconds);
        continue;
      }
      throw new FluxerApiError(429, error.code ?? "RATE_LIMITED", `Fluxer rate limit: retry after ${seconds} s.`);
    }
    throw toApiError(response, error);
  }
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
    // Stryker disable next-line ConditionalExpression: a property read on a non-null primitive gives undefined, the same as on {}.
    return parsed !== null && typeof parsed === "object" ? (parsed as ErrorBody) : {};
  } catch {
    return {};
  }
}

// The body's retry_after is exact. The Retry-After header is rounded up to whole seconds.
function retryAfterSeconds(error: ErrorBody, response: Response): number {
  if (typeof error.retry_after === "number") return error.retry_after;
  const header = Number(response.headers.get("Retry-After"));
  // Stryker disable next-line ConditionalExpression: isFinite differs only for the header "Infinity", which Fluxer never sends.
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
