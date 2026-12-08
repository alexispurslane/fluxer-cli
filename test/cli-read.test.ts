import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { run } from "../src/cli";
import { attachment, dmChannel, guild, guildChannel, message, user } from "./support/fixtures";
import { randomMessageText, seededRandom } from "./support/random";
import { type CliHarness, startHarness } from "./support/run-cli";

const ALICE = user("1450000000000000001", "alice", "Alice");
const BOB = user("1450000000000000002", "bob", "Bob");
const CAROL = user("1450000000000000003", "carol");
const CHANNEL = "1450000000000000201";
const SEED = 20261207;

let h: CliHarness;
beforeEach(() => {
  h = startHarness();
});
afterEach(() => h.stop());

describe("whoami", () => {
  test("prints the signed-in user's display name, username and ID", async () => {
    h.fluxer.route("GET", "/v1/users/@me", () => Response.json({ ...ALICE, email: "alice@example.test" }));

    const result = await h.cli(["whoami"]);

    expect(result).toEqual({ code: 0, stdout: "Alice (@alice), user ID 1450000000000000001\n", stderr: "" });
  });
});

describe("conversations", () => {
  const GUILD = "1450000000000000200";
  beforeEach(() => {
    h.fluxer.route("GET", "/v1/users/@me/channels", () =>
      Response.json([
        dmChannel("1450000000000000101", [BOB], "1450000000000000500"),
        dmChannel("1450000000000000103", [CAROL], null),
        dmChannel("1450000000000000102", [BOB, CAROL], "1450000000000000900", "Weekend plans"),
      ]),
    );
    h.fluxer.route("GET", "/v1/users/@me/guilds", () => Response.json([guild(GUILD, "Fluxer HQ")]));
    h.fluxer.route("GET", `/v1/guilds/${GUILD}/channels`, () =>
      Response.json([
        guildChannel("1450000000000000201", GUILD, 0, "general", 1),
        guildChannel("1450000000000000205", GUILD, 4, "Text channels", 0),
        guildChannel("1450000000000000204", GUILD, 2, "lounge", 2),
        guildChannel("1450000000000000203", GUILD, 5, "news", 0),
        guildChannel("1450000000000000206", GUILD, 15, "ideas", 3),
        guildChannel("1450000000000000207", GUILD, 998, "website", 4),
      ]),
    );
  });

  test("lists direct messages newest first, then each guild's message channels by position", async () => {
    const result = await h.cli(["conversations"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        "Direct messages",
        '  1450000000000000102  group "Weekend plans" with Bob (@bob), carol (@carol)',
        "  1450000000000000101  DM with Bob (@bob)",
        "  1450000000000000103  DM with carol (@carol)",
        "",
        "Fluxer HQ (guild 1450000000000000200)",
        "  1450000000000000203  #news (announcements)",
        "  1450000000000000201  #general",
        "  1450000000000000204  #lounge (voice)",
        "",
      ].join("\n"),
    );
  });

  test("--json prints the direct messages and the guilds with all their channels", async () => {
    const result = await h.cli(["conversations", "--json"]);
    const parsed = JSON.parse(result.stdout);

    expect(parsed.direct_messages).toHaveLength(3);
    expect(parsed.guilds).toHaveLength(1);
    expect(parsed.guilds[0].name).toBe("Fluxer HQ");
    expect(parsed.guilds[0].channels).toHaveLength(6);
  });

  test("marks stage channels, which hold messages too", async () => {
    h.fluxer.route("GET", `/v1/guilds/${GUILD}/channels`, () =>
      Response.json([guildChannel("1450000000000000208", GUILD, 13, "town-hall", 0)]),
    );

    const result = await h.cli(["conversations"]);

    expect(result.stdout).toContain("  1450000000000000208  #town-hall (stage)\n");
  });

  test("keeps Fluxer's order for direct messages with equal last activity", async () => {
    h.fluxer.route("GET", "/v1/users/@me/channels", () =>
      Response.json([
        dmChannel("1450000000000000111", [BOB], null),
        dmChannel("1450000000000000112", [CAROL], null),
        dmChannel("1450000000000000113", [BOB, CAROL], null),
        dmChannel("1450000000000000114", [CAROL, BOB], null),
      ]),
    );

    const result = await h.cli(["conversations"]);

    const ids = [...result.stdout.matchAll(/^ {2}(\d+) {2}(?:DM|group)/gm)].map((match) => match[1]);
    expect(ids).toEqual(["1450000000000000111", "1450000000000000112", "1450000000000000113", "1450000000000000114"]);
  });
});

describe("read", () => {
  const route = (messages: unknown[]) =>
    h.fluxer.route("GET", `/v1/channels/${CHANNEL}/messages`, () => Response.json(messages));

  test("prints a channel's messages oldest first with time, author, message ID and text", async () => {
    route([
      message({ id: "1450000000000000302", channel_id: CHANNEL, author: CAROL, content: "sure", timestamp: "2026-12-07T14:05:00.000000+00:00" }),
      message({ id: "1450000000000000301", channel_id: CHANNEL, author: BOB, content: "hello there\nlunch?", timestamp: "2026-12-07T14:03:21.123000+00:00" }),
    ]);

    const result = await h.cli(["read", CHANNEL]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        "[2026-12-07 14:03Z] Bob (@bob) · message 1450000000000000301",
        "  hello there",
        "  lunch?",
        "[2026-12-07 14:05Z] carol (@carol) · message 1450000000000000302",
        "  sure",
        "",
      ].join("\n"),
    );
  });

  test("marks the signed-in user's own messages", async () => {
    route([message({ id: "1450000000000000302", channel_id: CHANNEL, author: ALICE, content: "hi!", timestamp: "2026-12-07T14:05:00+00:00" })]);

    const result = await h.cli(["read", CHANNEL]);

    expect(result.stdout).toBe("[2026-12-07 14:05Z] Alice (@alice, you) · message 1450000000000000302\n  hi!\n");
  });

  test("shows which message a reply answers, attachments, and edits", async () => {
    route([
      message({
        id: "1450000000000000303",
        channel_id: CHANNEL,
        author: BOB,
        content: "",
        timestamp: "2026-12-07T14:06:00+00:00",
        edited_timestamp: "2026-12-07T14:07:00+00:00",
        attachments: [attachment("1450000000000000400", "photo.png", "https://media.example/photo.png")],
        message_reference: { channel_id: CHANNEL, message_id: "1450000000000000301", type: 0 },
      }),
    ]);

    const result = await h.cli(["read", CHANNEL]);

    expect(result.stdout).toBe(
      [
        "[2026-12-07 14:06Z] Bob (@bob) · message 1450000000000000303 · reply to 1450000000000000301 · edited",
        "  attachment: photo.png https://media.example/photo.png",
        "",
      ].join("\n"),
    );
  });

  test("asks Fluxer for 25 messages unless --limit says otherwise", async () => {
    route([]);

    await h.cli(["read", CHANNEL]);
    await h.cli(["read", CHANNEL, "--limit", "100"]);

    expect(h.fluxer.requests.map((r) => r.query.get("limit"))).toEqual(["25", "100"]);
  });

  test("passes --before, --after and --around to Fluxer", async () => {
    route([]);

    await h.cli(["read", CHANNEL, "--before", "1450000000000000999", "--after", "1450000000000000100"]);
    await h.cli(["read", CHANNEL, "--around", "1450000000000000555"]);

    expect(h.fluxer.requests[0]?.query.get("before")).toBe("1450000000000000999");
    expect(h.fluxer.requests[0]?.query.get("after")).toBe("1450000000000000100");
    expect(h.fluxer.requests[1]?.query.get("around")).toBe("1450000000000000555");
  });

  test("--json prints the messages exactly as Fluxer returned them", async () => {
    const messages = [message({ id: "1450000000000000301", channel_id: CHANNEL, author: BOB, content: "x", timestamp: "2026-12-07T14:03:00+00:00" })];
    route(messages);

    const result = await h.cli(["read", CHANNEL, "--json"]);

    expect(JSON.parse(result.stdout)).toEqual(messages);
  });

  test("says so when the channel has no messages", async () => {
    route([]);

    expect((await h.cli(["read", CHANNEL])).stdout).toBe("No messages.\n");
  });

  test("shows an attachment whose link has expired", async () => {
    route([
      message({
        id: "1450000000000000304",
        channel_id: CHANNEL,
        author: BOB,
        content: "",
        timestamp: "2026-12-07T14:08:00+00:00",
        attachments: [attachment("1450000000000000401", "old.png", null)],
      }),
    ]);

    expect((await h.cli(["read", CHANNEL])).stdout).toContain("  attachment: old.png (expired)\n");
  });

  test("prints a timestamp that it cannot parse exactly as Fluxer sent it", async () => {
    route([message({ id: "1450000000000000305", channel_id: CHANNEL, author: BOB, content: "hi", timestamp: "sometime" })]);

    expect((await h.cli(["read", CHANNEL])).stdout).toStartWith("[sometime] Bob (@bob) · message 1450000000000000305\n");
  });

  // Indented text lines can't pass as headers, so a message can't fake another
  // message, and the text of each message comes back whole.
  test(`indents every text line of every message (seed ${SEED})`, async () => {
    const random = seededRandom(SEED);
    for (let round = 0; round < 40; round++) {
      const count = 1 + Math.floor(random() * 4);
      const oldestFirst = Array.from({ length: count }, (_, i) =>
        message({
          id: String(1450000000000000600n + BigInt(round * 10 + i)),
          channel_id: CHANNEL,
          author: BOB,
          content: randomMessageText(random),
          timestamp: "2026-12-07T14:03:00+00:00",
        }),
      );
      route([...oldestFirst].reverse());

      const { stdout } = await h.cli(["read", CHANNEL]);

      const texts: string[][] = [];
      for (const line of stdout.split("\n").slice(0, -1)) {
        if (line.startsWith("  ")) texts.at(-1)!.push(line.slice(2));
        else texts.push([]);
      }
      expect(texts.map((lines) => lines.join("\n"))).toEqual(oldestFirst.map((m) => m.content));
    }
  });
});

describe("search", () => {
  const routeSearch = (body: unknown) => h.fluxer.route("POST", "/v1/search/messages", () => Response.json(body));
  const empty = { messages: [], channels: [], total: 0, hits_per_page: 25, page: 1 };

  test("searches every DM and guild when no guild or channel is given", async () => {
    routeSearch(empty);

    await h.cli(["search", "lunch plans"]);

    expect(h.fluxer.requests[0]?.body).toEqual({ content: "lunch plans", scope: "all", hits_per_page: 25 });
  });

  test("limits the search to a guild, a channel and an author when asked", async () => {
    routeSearch(empty);

    await h.cli(["search", "lunch", "--guild", "1450000000000000200", "--author", "1450000000000000002", "--limit", "5"]);
    await h.cli(["search", "lunch", "--channel", CHANNEL]);

    expect(h.fluxer.requests[0]?.body).toEqual({
      content: "lunch",
      scope: "current",
      context_guild_id: "1450000000000000200",
      author_id: ["1450000000000000002"],
      hits_per_page: 5,
    });
    expect(h.fluxer.requests[1]?.body).toEqual({ content: "lunch", scope: "current", context_channel_id: CHANNEL, hits_per_page: 25 });
  });

  test("prints each match with the name of its channel, newest first", async () => {
    routeSearch({
      messages: [
        message({ id: "1450000000000000301", channel_id: CHANNEL, author: BOB, content: "lunch at noon?", timestamp: "2026-12-07T14:03:00+00:00" }),
        message({ id: "1450000000000000250", channel_id: "1450000000000000101", author: BOB, content: "lunch tomorrow", timestamp: "2026-12-06T09:00:00+00:00" }),
      ],
      channels: [guildChannel(CHANNEL, "1450000000000000200", 0, "general", 0), dmChannel("1450000000000000101", [BOB], null)],
      total: 40,
      hits_per_page: 25,
      page: 1,
    });

    const result = await h.cli(["search", "lunch"]);

    expect(result.stdout).toBe(
      [
        "2 of 40 matches, newest first",
        "[2026-12-07 14:03Z] Bob (@bob) · message 1450000000000000301 · in #general",
        "  lunch at noon?",
        "[2026-12-06 09:00Z] Bob (@bob) · message 1450000000000000250 · in DM with Bob (@bob)",
        "  lunch tomorrow",
        "",
      ].join("\n"),
    );
  });

  test("names personal notes, unnamed groups and unknown channels in match headers", async () => {
    const at = (id: string, channelId: string) =>
      message({ id, channel_id: channelId, author: ALICE, content: "lunch", timestamp: "2026-12-07T14:03:00+00:00" });
    routeSearch({
      messages: [at("1450000000000000303", ALICE.id), at("1450000000000000302", "1450000000000000102"), at("1450000000000000301", "1450000000000000999")],
      channels: [{ id: ALICE.id, type: 999 }, dmChannel("1450000000000000102", [BOB, CAROL], null)],
      total: 3,
      hits_per_page: 25,
      page: 1,
    });

    const headers = (await h.cli(["search", "lunch"])).stdout.split("\n").filter((line) => line.startsWith("["));

    expect(headers.map((line) => line.split(" · in ")[1])).toEqual([
      "personal notes",
      "group with Bob (@bob), carol (@carol)",
      "channel 1450000000000000999",
    ]);
  });

  test("says when Fluxer is still building the search index", async () => {
    routeSearch({ indexing: true });

    const result = await h.cli(["search", "lunch"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/still indexing/i);
  });

  test("joins several words into one search text", async () => {
    routeSearch(empty);

    await h.cli(["search", "lunch", "plans"]);

    expect((h.fluxer.requests[0]?.body as { content: string }).content).toBe("lunch plans");
  });
});

describe("mentions", () => {
  test("prints recent mentions newest first with their channel", async () => {
    h.fluxer.route("GET", "/v1/users/@me/mentions", () =>
      Response.json([
        message({ id: "1450000000000000301", channel_id: CHANNEL, author: BOB, content: "@alice can you check this?", timestamp: "2026-12-07T14:03:00+00:00" }),
      ]),
    );

    const result = await h.cli(["mentions", "--limit", "10"]);

    expect(h.fluxer.requests[0]?.query.get("limit")).toBe("10");
    expect(result.stdout).toBe(
      "[2026-12-07 14:03Z] Bob (@bob) · message 1450000000000000301 · in channel 1450000000000000201\n  @alice can you check this?\n",
    );
  });

  test("says so when no message mentions you", async () => {
    h.fluxer.route("GET", "/v1/users/@me/mentions", () => Response.json([]));

    expect((await h.cli(["mentions"])).stdout).toBe("No mentions.\n");
  });
});

describe("usage and errors", () => {
  test("a channel ID that is not a snowflake is a usage error with exit code 2", async () => {
    const result = await h.cli(["read", "general"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("general");
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test("a --limit outside the allowed range is a usage error", async () => {
    const tooMany = await h.cli(["read", CHANNEL, "--limit", "101"]);
    expect(tooMany.code).toBe(2);
    expect(tooMany.stderr).toContain("--limit must be a whole number from 1 to 100");
    expect((await h.cli(["read", CHANNEL, "--limit", "0"])).code).toBe(2);
    expect((await h.cli(["search", "x", "--limit", "26"])).code).toBe(2);
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test("an unknown command is a usage error that points to help", async () => {
    const result = await h.cli(["frobnicate"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("frobnicate");
    expect(result.stderr).toContain("fluxer-cli help");
  });

  test("an unknown option is a usage error", async () => {
    expect((await h.cli(["read", CHANNEL, "--sideways"])).code).toBe(2);
  });

  test("a Fluxer error exits with code 1 and prints Fluxer's code and message", async () => {
    h.fluxer.route("GET", `/v1/channels/${CHANNEL}/messages`, () =>
      Response.json({ code: "MISSING_ACCESS", message: "Missing access" }, { status: 403 }),
    );

    const result = await h.cli(["read", CHANNEL]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("MISSING_ACCESS");
    expect(result.stderr).toContain("Missing access");
  });

  test("a missing desktop store exits with code 1 and names the file", async () => {
    let stderr = "";
    const code = await run(["whoami"], {
      env: { HOME: "/nonexistent", FLUXER_DESKTOP_STORE: "/nonexistent/store.sqlite3" },
      stdin: async () => "",
      stdout: () => {},
      stderr: (text) => {
        stderr += text;
      },
    });

    expect(code).toBe(1);
    expect(stderr).toContain("/nonexistent/store.sqlite3");
  });

  test("help prints the usage of every command", async () => {
    const result = await h.cli(["help"]);

    expect(result.code).toBe(0);
    for (const command of ["whoami", "conversations", "read", "search", "mentions"]) {
      expect(result.stdout).toContain(`fluxer-cli ${command}`);
    }
  });

  test.each(["--help", "-h"])("%s prints the same text as help", async (flag) => {
    const help = await h.cli(["help"]);

    expect(await h.cli([flag])).toEqual(help);
  });

  test("no command at all is a usage error", async () => {
    const result = await h.cli([]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("no command given");
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test.each(["abc145", "145abc", "1".repeat(21)])("rejects %p as a channel ID", async (id) => {
    const result = await h.cli(["read", id]);

    expect(result.code).toBe(2);
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test("accepts --limit 1, the smallest page", async () => {
    h.fluxer.route("GET", `/v1/channels/${CHANNEL}/messages`, () => Response.json([]));

    const result = await h.cli(["read", CHANNEL, "--limit", "1"]);

    expect(result.code).toBe(0);
    expect(h.fluxer.requests[0]?.query.get("limit")).toBe("1");
  });

  test("read takes exactly one channel ID", async () => {
    const result = await h.cli(["read", CHANNEL, CHANNEL]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("expected one channel ID");
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test("search without text is a usage error and sends nothing", async () => {
    const result = await h.cli(["search", "--guild", "1450000000000000200"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("expected the text to search for");
    expect(h.fluxer.requests).toHaveLength(0);
  });

  test.each([
    [["read", "x"], "The channel ID"],
    [["read", CHANNEL, "--before", "x"], "--before"],
    [["read", CHANNEL, "--after", "x"], "--after"],
    [["read", CHANNEL, "--around", "x"], "--around"],
    [["search", "lunch", "--guild", "x"], "--guild"],
    [["search", "lunch", "--channel", "x"], "--channel"],
    [["search", "lunch", "--author", "x"], "--author"],
  ])("names the argument that holds a bad ID: %p", async (args, name) => {
    const result = await h.cli(args);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`${name} must be a numeric Fluxer ID`);
    expect(h.fluxer.requests).toHaveLength(0);
  });
});
