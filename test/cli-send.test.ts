import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { run } from "../src/cli";
import { rateLimited } from "./support/fake-fluxer";
import { message, user } from "./support/fixtures";
import { randomMessageText, seededRandom } from "./support/random";
import { type CliHarness, startHarness } from "./support/run-cli";

const ALICE = user("1450000000000000001", "alice", "Alice");
const CHANNEL = "1450000000000000201";
const SENT_ID = "1450000000000000777";
const SEED = 20261207;

let h: CliHarness;
let sentBodies: { content?: string; nonce?: string; message_reference?: unknown }[];
beforeEach(() => {
  h = startHarness();
  sentBodies = [];
  h.fluxer.route("POST", `/v1/channels/${CHANNEL}/messages`, (request) => {
    const body = request.body as { content: string; nonce: string };
    sentBodies.push(body);
    return Response.json(
      message({ id: SENT_ID, channel_id: CHANNEL, author: ALICE, content: body.content, timestamp: "2026-12-07T15:00:00+00:00" }),
    );
  });
});
afterEach(() => h.stop());

describe("send", () => {
  test("posts the text to the channel and prints the new message's ID", async () => {
    const result = await h.cli(["send", CHANNEL, "on my way"]);

    expect(result).toEqual({ code: 0, stdout: `Sent message ${SENT_ID} to channel ${CHANNEL}\n`, stderr: "" });
    expect(sentBodies[0]?.content).toBe("on my way");
  });

  test("joins several text arguments with spaces", async () => {
    await h.cli(["send", CHANNEL, "on", "my", "way"]);

    expect(sentBodies[0]?.content).toBe("on my way");
  });

  test("reads the text from standard input when no text argument is given", async () => {
    await h.cli(["send", CHANNEL], "first line\nsecond line\n");

    expect(sentBodies[0]?.content).toBe("first line\nsecond line");
  });

  test("reads the text from standard input when the text argument is -", async () => {
    await h.cli(["send", CHANNEL, "-"], "from stdin\n");

    expect(sentBodies[0]?.content).toBe("from stdin");
  });

  test("--reply-to makes the message a reply to that message", async () => {
    await h.cli(["send", CHANNEL, "agreed", "--reply-to", "1450000000000000301"]);

    expect(sentBodies[0]?.message_reference).toEqual({ message_id: "1450000000000000301" });
  });

  test("a retried send reuses its nonce, so Fluxer posts the message only once", async () => {
    let call = 0;
    h.fluxer.route("POST", `/v1/channels/${CHANNEL}/messages`, (request) => {
      sentBodies.push(request.body as { nonce: string });
      return call++ === 0
        ? rateLimited(0.01)
        : Response.json(message({ id: SENT_ID, channel_id: CHANNEL, author: ALICE, content: "x", timestamp: "2026-12-07T15:00:00+00:00" }));
    });

    await h.cli(["send", CHANNEL, "x"]);

    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[0]?.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(sentBodies[1]?.nonce).toBe(sentBodies[0]!.nonce!);
  });

  test("two sends use different nonces", async () => {
    await h.cli(["send", CHANNEL, "one"]);
    await h.cli(["send", CHANNEL, "two"]);

    expect(sentBodies[0]?.nonce).not.toBe(sentBodies[1]!.nonce!);
  });

  test("--json prints the message that Fluxer created", async () => {
    const result = await h.cli(["send", CHANNEL, "hi", "--json"]);

    expect(JSON.parse(result.stdout)).toMatchObject({ id: SENT_ID, channel_id: CHANNEL, content: "hi" });
  });

  test("refuses to send an empty message", async () => {
    const result = await h.cli(["send", CHANNEL], "  \n");

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/empty/i);
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test("refuses a channel ID that is not a snowflake", async () => {
    const result = await h.cli(["send", "general", "hi"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('The channel ID must be a numeric Fluxer ID, not "general"');
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test("is listed in help", async () => {
    expect((await h.cli(["help"])).stdout).toContain("fluxer-cli send");
  });

  test("sends - followed by more words as text, not as a request to read standard input", async () => {
    const result = await h.cli(["send", CHANNEL, "-", "dash", "list"], "standard input");

    expect(result.code).toBe(0);
    expect(sentBodies[0]?.content).toBe("- dash list");
  });

  test("without a channel ID is a usage error", async () => {
    const result = await h.cli(["send"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("expected a channel ID");
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test("names --reply-to when its ID is bad", async () => {
    const result = await h.cli(["send", CHANNEL, "hi", "--reply-to", "x"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--reply-to must be a numeric Fluxer ID");
    expect(h.fluxer.requests).toHaveLength(0);
  });

  // The user chose no confirmation step for send: an agent that runs send
  // posts at once. A confirmation prompt would have to read standard input.
  test("posts at once and asks for no confirmation, as the user decided", async () => {
    let stdout = "";
    const code = await run(["send", CHANNEL, "on my way"], {
      env: { FLUXER_DESKTOP_STORE: h.storePath },
      stdin: () => {
        throw new Error("send must not read standard input when the text is given");
      },
      stdout: (text) => {
        stdout += text;
      },
      stderr: () => {},
    });

    expect(code).toBe(0);
    expect(sentBodies).toHaveLength(1);
    expect(stdout).toBe(`Sent message ${SENT_ID} to channel ${CHANNEL}\n`);
  });

  test(`sends any text from standard input unchanged apart from trailing whitespace (seed ${SEED})`, async () => {
    const random = seededRandom(SEED);
    for (let round = 0; round < 100; round++) {
      const text = randomMessageText(random);

      const result = await h.cli(["send", CHANNEL], text);

      expect(result.code).toBe(0);
      expect(sentBodies.at(-1)?.content).toBe(text.trimEnd());
    }
  });
});
