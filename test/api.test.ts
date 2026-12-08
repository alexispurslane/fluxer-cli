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
const api = () => createFluxerApi(() => sessionWith(ALICE_TOKEN));

describe("FluxerApi.request", () => {
  test("sends the session token as a bare Authorization header to the /v1 route under the API base", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json({ id: "1450000000000000001", username: "alice" }));

    const me = await api().request("GET", "/users/@me");

    expect(me).toEqual({ id: "1450000000000000001", username: "alice" });
    expect(fluxer.requests[0]?.path).toBe("/api/v1/users/@me");
    expect(fluxer.requests[0]?.headers.get("authorization")).toBe(ALICE_TOKEN);
  });

  test("reads the session again for every request, so a new desktop sign-in takes effect at once", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json({}));
    const tokens = ["flx_first000000000000000000000000000000", "flx_second00000000000000000000000000000"];
    let call = 0;
    const rotating = createFluxerApi(() => sessionWith(tokens[call++]!));

    await rotating.request("GET", "/users/@me");
    await rotating.request("GET", "/users/@me");

    expect(fluxer.requests.map((r) => r.headers.get("authorization"))).toEqual(tokens);
  });

  test("encodes query parameters and leaves out the undefined ones", async () => {
    fluxer.route("GET", "/v1/channels/42/messages", () => Response.json([]));

    await api().request("GET", "/channels/42/messages", { query: { limit: 50, before: undefined, around: "77" } });

    expect(fluxer.requests[0]?.query.toString()).toBe("limit=50&around=77");
  });

  test("sends a body as JSON with a JSON content type", async () => {
    fluxer.route("POST", "/v1/channels/42/messages", () => Response.json({ id: "9" }));

    await api().request("POST", "/channels/42/messages", { body: { content: "hello" } });

    expect(fluxer.requests[0]?.headers.get("content-type")).toBe("application/json");
    expect(fluxer.requests[0]?.body).toEqual({ content: "hello" });
  });

  test("returns undefined for a response with no content", async () => {
    fluxer.route("POST", "/v1/read-states/ack-bulk", () => new Response(null, { status: 204 }));

    expect(await api().request("POST", "/read-states/ack-bulk", { body: {} })).toBeUndefined();
  });

  test("waits retry_after seconds and then sends a rate-limited request again", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () => (call++ === 0 ? rateLimited(0.2) : Response.json({ ok: true })));
    const started = performance.now();

    const result = await api().request("GET", "/users/@me");

    expect(result).toEqual({ ok: true });
    expect(fluxer.requests).toHaveLength(2);
    expect(performance.now() - started).toBeGreaterThanOrEqual(190);
  });

  test("uses the Retry-After header when the 429 body has no retry_after", async () => {
    let call = 0;
    fluxer.route("GET", "/v1/users/@me", () =>
      call++ === 0
        ? Response.json({ code: "RATE_LIMITED", message: "slow down" }, { status: 429, headers: { "Retry-After": "1" } })
        : Response.json({ ok: true }),
    );
    const started = performance.now();

    await api().request("GET", "/users/@me");

    expect(performance.now() - started).toBeGreaterThanOrEqual(990);
  });

  test("gives up after three retries and reports the rate limit", async () => {
    fluxer.route("GET", "/v1/users/@me", () => rateLimited(0.01));

    const failure = api().request("GET", "/users/@me");

    await expect(failure).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    await failure.catch(() => {});
    expect(fluxer.requests).toHaveLength(4);
  });

  test("reports a rate limit at once when retry_after is longer than it is willing to wait", async () => {
    fluxer.route("GET", "/v1/users/@me", () => rateLimited(3600));

    const failure = api().request("GET", "/users/@me");

    await expect(failure).rejects.toThrow(/3600/);
    await failure.catch(() => {});
    expect(fluxer.requests).toHaveLength(1);
  });

  test("turns a Fluxer error response into an error with its status, code and message", async () => {
    fluxer.route("POST", "/v1/channels/42/messages", () =>
      Response.json({ code: "MISSING_PERMISSIONS", message: "You lack permissions to perform that action" }, { status: 403 }),
    );

    const failure = api().request("POST", "/channels/42/messages", { body: { content: "hi" } });

    await expect(failure).rejects.toBeInstanceOf(FluxerApiError);
    await expect(failure).rejects.toMatchObject({ status: 403, code: "MISSING_PERMISSIONS" });
    await expect(failure).rejects.toThrow(/You lack permissions to perform that action/);
  });

  test("tells the person to sign in again when Fluxer rejects the token", async () => {
    fluxer.route("GET", "/v1/users/@me", () => Response.json({ code: "UNAUTHORIZED", message: "Unauthorized" }, { status: 401 }));

    await expect(api().request("GET", "/users/@me")).rejects.toThrow(/sign in again/i);
  });

  test("reports the HTTP status when an error response has no Fluxer error body", async () => {
    fluxer.route("GET", "/v1/users/@me", () => new Response("Bad Gateway", { status: 502, statusText: "Bad Gateway" }));

    await expect(api().request("GET", "/users/@me")).rejects.toMatchObject({ status: 502, code: "HTTP_502" });
  });
});
