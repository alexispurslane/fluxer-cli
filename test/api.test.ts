import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createFluxerApi, FluxerApiError } from "../src/api";
import type { Session } from "../src/session";
import { type FakeFluxer, rateLimited, startFakeFluxer } from "./support/fake-fluxer";

let fluxer: FakeFluxer;
beforeEach(() => {
  fluxer = startFakeFluxer();
});
afterEach(() => fluxer.stop());

function sessionWith(token: string): Session {
  return {
    token,
    apiBase: fluxer.apiBase,
    userId: "1450000000000000001",
    username: "alice",
    storePath: "/unused",
  };
}

const ALICE_TOKEN = "flx_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
let waits: number[];
beforeEach(() => {
  waits = [];
});
const recordWait = async (seconds: number) => {
  waits.push(seconds);
};
const api = () => createFluxerApi(() => sessionWith(ALICE_TOKEN), recordWait);

describe("FluxerApi", () => {
  test("sends the session token as a bare Authorization header to the /v1 route under the API base", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json({ id: "1450000000000000001", username: "alice" }));

    const me = await api().get("/users/@me");

    expect(me).toEqual({ id: "1450000000000000001", username: "alice" });
    expect(fluxer.requests[0]?.path).toBe("/api/v1/users/@me");
    expect(fluxer.requests[0]?.headers.get("authorization")).toBe(ALICE_TOKEN);
  });

  test("names itself fluxer-cli in the User-Agent header, so Fluxer can tell its requests from the desktop app's", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json({}));

    await api().get("/users/@me");

    expect(fluxer.requests[0]?.headers.get("user-agent")).toStartWith("fluxer-cli/");
  });

  test("reads the session again for every request, so a new desktop sign-in takes effect at once", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json({}));
    const tokens = ["flx_first000000000000000000000000000000", "flx_second00000000000000000000000000000"];
    let call = 0;
    const rotating = createFluxerApi(() => sessionWith(tokens[call++]!));

    await rotating.get("/users/@me");
    await rotating.get("/users/@me");

    expect(fluxer.requests.map((r) => r.headers.get("authorization"))).toEqual(tokens);
  });

  test("encodes query parameters and leaves out the undefined ones", async () => {
    fluxer.route("GET", "/v1/channels/42/messages", () => Response.json([]));

    await api().get("/channels/42/messages", { limit: 50, before: undefined, around: "77" });

    expect(fluxer.requests[0]?.query.toString()).toBe("limit=50&around=77");
  });

  test("sends a body as JSON with a JSON content type", async () => {
    fluxer.route("POST", "/v1/channels/42/messages", () => Response.json({ id: "9" }));

    await api().post("/channels/42/messages", { content: "hello" });

    expect(fluxer.requests[0]?.headers.get("content-type")).toBe("application/json");
    expect(fluxer.requests[0]?.body).toEqual({ content: "hello" });
  });

  test("returns undefined for a response with no content", async () => {
    fluxer.route("POST", "/v1/read-states/ack-bulk", () => new Response(null, { status: 204 }));

    expect(await api().post("/read-states/ack-bulk", {})).toBeUndefined();
  });

  // The default pause really sleeps. Every other test records the pause instead.
  test("sleeps retry_after seconds by default before it sends a rate-limited request again", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () => (call++ === 0 ? rateLimited(0.05) : Response.json({ ok: true })));
    const started = performance.now();

    const result = await createFluxerApi(() => sessionWith(ALICE_TOKEN)).get("/users/@me");

    expect(result).toEqual({ ok: true });
    expect(fluxer.requests).toHaveLength(2);
    expect(performance.now() - started).toBeGreaterThanOrEqual(45);
  });

  test("waits retry_after seconds and then sends a rate-limited request again", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () => (call++ === 0 ? rateLimited(0.2) : Response.json({ ok: true })));

    const result = await api().get("/users/@me");

    expect(result).toEqual({ ok: true });
    expect(waits).toEqual([0.2]);
    expect(fluxer.requests).toHaveLength(2);
  });

  test("waits the full ten seconds when retry_after asks for exactly that", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () => (call++ === 0 ? rateLimited(10) : Response.json({ ok: true })));

    await api().get("/users/@me");

    expect(waits).toEqual([10]);
  });

  test("uses the Retry-After header when the 429 body has no retry_after", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () =>
      call++ === 0
        ? Response.json({ code: "RATE_LIMITED", message: "slow down" }, { status: 429, headers: { "Retry-After": "2" } })
        : Response.json({ ok: true }),
    );

    await api().get("/users/@me");

    expect(waits).toEqual([2]);
  });

  test("prefers the exact retry_after in the 429 body to the rounded Retry-After header", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () =>
      call++ === 0
        ? Response.json({ code: "RATE_LIMITED", retry_after: 0.05 }, { status: 429, headers: { "Retry-After": "3600" } })
        : Response.json({ ok: true }),
    );

    expect(await api().get("/users/@me")).toEqual({ ok: true });
    expect(waits).toEqual([0.05]);
  });

  test("waits one second when a 429 response gives no wait time at all", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () =>
      call++ === 0 ? Response.json({ code: "RATE_LIMITED" }, { status: 429 }) : Response.json({ ok: true }),
    );

    await api().get("/users/@me");

    expect(waits).toEqual([1]);
    expect(fluxer.requests).toHaveLength(2);
  });

  test("gives up after three retries and reports the rate limit", async () => {
    fluxer.route("GET", "/v1/users/@me", () => rateLimited(0.01));

    const failure = api().get("/users/@me");

    await expect(failure).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    await failure.catch(() => {});
    expect(waits).toEqual([0.01, 0.01, 0.01]);
    expect(fluxer.requests).toHaveLength(4);
  });

  test("reports a rate limit at once when retry_after is longer than it is willing to wait", async () => {
    fluxer.route("GET", "/v1/users/@me", () => rateLimited(3600));

    const failure = api().get("/users/@me");

    await expect(failure).rejects.toThrow(/3600/);
    await failure.catch(() => {});
    expect(waits).toEqual([]);
    expect(fluxer.requests).toHaveLength(1);
  });

  test("reports a rate limit at once when only the Retry-After header asks for a long wait", async () => {
    fluxer.route("GET", "/v1/users/@me", () =>
      Response.json({ code: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": "3600" } }),
    );

    const failure = api().get("/users/@me");

    await expect(failure).rejects.toThrow(/3600/);
    await failure.catch(() => {});
    expect(waits).toEqual([]);
    expect(fluxer.requests).toHaveLength(1);
  });

  test("gives a 429 response without a Fluxer error code the code RATE_LIMITED", async () => {
    fluxer.route("GET", "/v1/users/@me", () => new Response("Too Many Requests", { status: 429, headers: { "Retry-After": "3600" } }));

    await expect(api().get("/users/@me")).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
  });

  test("turns a Fluxer error response into an error with its status, code and message", async () => {
    fluxer.route("POST", "/v1/channels/42/messages", () =>
      Response.json({ code: "MISSING_PERMISSIONS", message: "You lack permissions to perform that action" }, { status: 403 }),
    );

    const failure = api().post("/channels/42/messages", { content: "hi" });

    await expect(failure).rejects.toBeInstanceOf(FluxerApiError);
    await expect(failure).rejects.toMatchObject({ status: 403, code: "MISSING_PERMISSIONS" });
    await expect(failure).rejects.toThrow(/You lack permissions to perform that action/);
  });

  test("tells the person to sign in again when Fluxer rejects the token", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json({ code: "UNAUTHORIZED", message: "Unauthorized" }, { status: 401 }));

    await expect(api().get("/users/@me")).rejects.toThrow(/sign in again/i);
  });

  test("reports the HTTP status when an error response has no Fluxer error body", async () => {
    fluxer.route("GET", "/v1/users/@me", () => new Response("Bad Gateway", { status: 502, statusText: "Bad Gateway" }));

    await expect(api().get("/users/@me")).rejects.toMatchObject({ status: 502, code: "HTTP_502" });
  });

  test("reports the HTTP status when an error response body is JSON null", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json(null, { status: 500 }));

    const failure = api().get("/users/@me");

    await expect(failure).rejects.toBeInstanceOf(FluxerApiError);
    await expect(failure).rejects.toMatchObject({ status: 500, code: "HTTP_500" });
  });
});
