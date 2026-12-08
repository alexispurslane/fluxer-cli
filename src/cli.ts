// The command line: argument syntax and validation, the command table,
// output format (text or --json) and exit codes.
import { parseArgs } from "node:util";
import { createFluxerApi, type FluxerApi, type QueryValue } from "./api";
import type { Channel, Guild, Message, SearchIndexing, SearchResult, User } from "./fluxer-types";
import { describeChannel, displayName, formatConversations, formatMessages } from "./format";
import { readSession, type Session } from "./session";
import skillText from "../skill/SKILL.md" with { type: "text" };

/** The process boundary that `run` reads from and writes to. */
export interface CliIo {
  env: Record<string, string | undefined>;
  /** Reads all of standard input. */
  stdin: () => Promise<string>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

/** The exit code of a run: 0 for success, 1 for a Fluxer or session error, 2 for a usage error. */
export type ExitCode = 0 | 1 | 2;

/** Runs `fluxer-cli <argv>` and returns its exit code. */
export async function run(argv: string[], io: CliIo): Promise<ExitCode> {
  const [name, ...rest] = argv;
  try {
    if (name === "help" || name === "--help" || name === "-h") {
      io.stdout(helpText());
      return 0;
    }
    if (name === "skill") {
      io.stdout(skillText);
      return 0;
    }
    if (name === undefined) throw new UsageError("no command given");
    const command = COMMANDS[name];
    if (!command) throw new UsageError(`unknown command "${name}"`);
    const args = parseCommandArgs(command, rest);
    const session = () => readSession(io.env);
    const output = await command.run(args, { api: createFluxerApi(session), session, io });
    io.stdout(args.values.json ? `${JSON.stringify(output.json, null, 2)}\n` : output.text);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`fluxer-cli: ${error.message}\nRun "fluxer-cli help" for usage.\n`);
      return 2;
    }
    io.stderr(`fluxer-cli: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

class UsageError extends Error {
  // Stryker disable next-line StringLiteral: no code reads the error name. run() tells usage errors apart with instanceof.
  override name = "UsageError";
}

interface Context {
  api: FluxerApi;
  session: () => Session;
  io: CliIo;
}

/** What a command produces: the Fluxer data for --json, and its text rendering. */
interface Output {
  json: unknown;
  text: string;
}

type OptionValues = Record<string, string | boolean | undefined>;

interface Args {
  positionals: string[];
  values: OptionValues;
}

interface Command {
  /** The arguments after the command name, as help shows them. */
  usage: string;
  summary: string;
  /** The command's string options. Every command also takes --json. */
  options: string[];
  run(args: Args, context: Context): Promise<Output>;
}

function parseCommandArgs(command: Command, argv: string[]): Args {
  const options: Record<string, { type: "string" | "boolean" }> = { json: { type: "boolean" } };
  for (const option of command.options) options[option] = { type: "string" };
  try {
    const { positionals, values } = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
    return { positionals, values };
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function snowflake(label: string, value: string | boolean | undefined): string {
  // Stryker disable next-line ConditionalExpression: the pattern also rejects String(true) and String(undefined), so the typeof check only narrows the type.
  if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) {
    throw new UsageError(`${label} must be a numeric Fluxer ID, not "${String(value)}"`);
  }
  return value;
}

function optionalSnowflake(label: string, value: string | boolean | undefined): string | undefined {
  return value === undefined ? undefined : snowflake(label, value);
}

function limit(value: string | boolean | undefined, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new UsageError(`--limit must be a whole number from 1 to ${max}, not "${String(value)}"`);
  }
  return parsed;
}

function onePositional(args: Args, label: string): string {
  if (args.positionals.length !== 1) throw new UsageError(`expected one ${label}`);
  return args.positionals[0]!;
}

async function whoami(_args: Args, { api }: Context): Promise<Output> {
  const me = await api.get<User>("/users/@me");
  return { json: me, text: `${displayName(me)}, user ID ${me.id}\n` };
}

async function conversations(_args: Args, { api }: Context): Promise<Output> {
  const [directMessages, guilds] = await Promise.all([
    api.get<Channel[]>("/users/@me/channels"),
    api.get<Guild[]>("/users/@me/guilds"),
  ]);
  const withChannels = await Promise.all(
    guilds.map(async (guild) => ({ guild, channels: await api.get<Channel[]>(`/guilds/${guild.id}/channels`) })),
  );
  return {
    json: { direct_messages: directMessages, guilds: withChannels.map(({ guild, channels }) => ({ ...guild, channels })) },
    text: formatConversations(directMessages, withChannels),
  };
}

async function read(args: Args, { api, session }: Context): Promise<Output> {
  const channelId = snowflake("The channel ID", onePositional(args, "channel ID"));
  const query: Record<string, QueryValue> = {
    limit: limit(args.values.limit, 100, 25),
    before: optionalSnowflake("--before", args.values.before),
    after: optionalSnowflake("--after", args.values.after),
    around: optionalSnowflake("--around", args.values.around),
  };
  const newestFirst = await api.get<Message[]>(`/channels/${channelId}/messages`, query);
  const text = newestFirst.length === 0 ? "No messages.\n" : formatMessages([...newestFirst].reverse(), session().userId);
  return { json: newestFirst, text };
}

async function search(args: Args, { api, session }: Context): Promise<Output> {
  if (args.positionals.length === 0) throw new UsageError("expected the text to search for");
  const guildId = optionalSnowflake("--guild", args.values.guild);
  const channelId = optionalSnowflake("--channel", args.values.channel);
  const authorId = optionalSnowflake("--author", args.values.author);
  const body = {
    content: args.positionals.join(" "),
    scope: guildId || channelId ? "current" : "all",
    ...(guildId ? { context_guild_id: guildId } : {}),
    ...(channelId ? { context_channel_id: channelId } : {}),
    ...(authorId ? { author_id: [authorId] } : {}),
    hits_per_page: limit(args.values.limit, 25, 25),
  };
  const result = await api.post<SearchResult | SearchIndexing>("/search/messages", body);
  if ("indexing" in result) {
    return { json: result, text: "Fluxer is still indexing these messages. Run the search again in a few seconds.\n" };
  }
  const channels = new Map(result.channels.map((channel) => [channel.id, channel]));
  const where = (id: string) => {
    const channel = channels.get(id);
    return channel ? describeChannel(channel) : `channel ${id}`;
  };
  const header = `${result.messages.length} of ${result.total} matches, newest first\n`;
  return { json: result, text: header + formatMessages(result.messages, session().userId, where) };
}

async function mentions(args: Args, { api, session }: Context): Promise<Output> {
  const messages = await api.get<Message[]>("/users/@me/mentions", { limit: limit(args.values.limit, 100, 25) });
  const text = messages.length === 0 ? "No mentions.\n" : formatMessages(messages, session().userId, (id) => `channel ${id}`);
  return { json: messages, text };
}

async function send(args: Args, { api, io }: Context): Promise<Output> {
  const [channelArg, ...words] = args.positionals;
  if (channelArg === undefined) throw new UsageError("expected a channel ID");
  const channelId = snowflake("The channel ID", channelArg);
  const replyTo = optionalSnowflake("--reply-to", args.values["reply-to"]);
  const fromStdin = words.length === 0 || (words.length === 1 && words[0] === "-");
  const content = (fromStdin ? await io.stdin() : words.join(" ")).trimEnd();
  if (content === "") throw new UsageError("the message is empty");
  // Fluxer returns the first message again when a nonce repeats in the same
  // channel within 5 minutes, so a retry after a rate limit can't post twice.
  const body = {
    content,
    nonce: crypto.randomUUID().replaceAll("-", ""),
    ...(replyTo ? { message_reference: { message_id: replyTo } } : {}),
  };
  const sent = await api.post<Message>(`/channels/${channelId}/messages`, body);
  return { json: sent, text: `Sent message ${sent.id} to channel ${channelId}\n` };
}

// Stryker disable StringLiteral,ArrayDeclaration: the usage lines, summaries and
// help text are prose for people. Tests check that help names every command and
// that each option works, not the wording. An empty option list that gains a
// name lets whoami or conversations accept an option they ignore.
const COMMANDS: Record<string, Command> = {
  whoami: { usage: "", summary: "Show the signed-in account.", options: [], run: whoami },
  conversations: {
    usage: "",
    summary: "List direct messages and guild channels with their IDs.",
    options: [],
    run: conversations,
  },
  read: {
    usage: "<channel-id> [--limit 1-100] [--before ID] [--after ID] [--around ID]",
    summary: "Print a channel's messages, oldest first (25 by default).",
    options: ["limit", "before", "after", "around"],
    run: read,
  },
  search: {
    usage: "<text> [--guild ID] [--channel ID] [--author ID] [--limit 1-25]",
    summary: "Search messages in all DMs and guilds, or in one guild or channel.",
    options: ["guild", "channel", "author", "limit"],
    run: search,
  },
  mentions: {
    usage: "[--limit 1-100]",
    summary: "Print recent messages that mention you, newest first.",
    options: ["limit"],
    run: mentions,
  },
  send: {
    usage: "<channel-id> [text…] [--reply-to MESSAGE-ID]",
    summary: "Send a message as you, at once and with no confirmation. Without text, or with -, reads standard input.",
    options: ["reply-to"],
    run: send,
  },
};

function helpText(): string {
  const commands = Object.entries(COMMANDS).flatMap(([name, command]) => [
    `  fluxer-cli ${name}${command.usage ? ` ${command.usage}` : ""}`,
    `      ${command.summary}`,
  ]);
  return [
    "fluxer-cli reads and sends Fluxer messages as the person signed in to the Fluxer desktop app.",
    "",
    "Commands:",
    ...commands,
    "  fluxer-cli skill",
    "      Print an agent skill file that teaches an agent to use fluxer-cli.",
    "  fluxer-cli help",
    "      Print this help.",
    "",
    "Every command except skill and help takes --json, which prints Fluxer's JSON response instead of text.",
    "",
    "Environment:",
    "  FLUXER_DESKTOP_STORE  The desktop app's desktop-app-store.sqlite3, when it is not in a default location.",
    "",
  ].join("\n");
}
// Stryker restore StringLiteral,ArrayDeclaration
