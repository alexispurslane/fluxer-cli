// Plain-text rendering of Fluxer objects, for people and for agents. Every
// line that names a message, channel or guild includes its ID, so a reader
// can pass it to the next command.
import { type Channel, ChannelType, type Guild, type Message, type User } from "./fluxer-types";

/** `Display Name (@username)`, with `, you` added for the signed-in user. */
export function displayName(user: User, selfId?: string): string {
  const you = user.id === selfId ? ", you" : "";
  return `${user.global_name ?? user.username} (@${user.username}${you})`;
}

/** A short name for a channel, such as `#general` or `DM with Bob (@bob)`. */
export function describeChannel(channel: Channel): string {
  // Stryker disable next-line ArrayDeclaration: Fluxer sends recipients with every DM and group. Only guild channels lack them, and their names do not use recipients.
  const recipients = (channel.recipients ?? []).map((user) => displayName(user)).join(", ");
  switch (channel.type) {
    case ChannelType.DM:
      return `DM with ${recipients}`;
    case ChannelType.GROUP_DM:
      return channel.name ? `group "${channel.name}" with ${recipients}` : `group with ${recipients}`;
    case ChannelType.DM_PERSONAL_NOTES:
      return "personal notes";
    default:
      return `#${channel.name ?? channel.id}`;
  }
}

/** Minute precision in UTC, such as `2026-12-07 14:03Z`. */
function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return `${date.toISOString().slice(0, 16).replace("T", " ")}Z`;
}

/**
 * Renders messages in the given order, one header line each and the text
 * indented below it. `where` adds the channel of each message to its header.
 */
export function formatMessages(messages: Message[], selfId: string, where?: (channelId: string) => string): string {
  return messages.map((message) => formatMessage(message, selfId, where)).join("");
}

function formatMessage(message: Message, selfId: string, where?: (channelId: string) => string): string {
  const header = [`[${formatTime(message.timestamp)}] ${displayName(message.author, selfId)}`, `message ${message.id}`];
  const repliedTo = message.message_reference?.type === 0 ? message.message_reference.message_id : undefined;
  if (repliedTo) header.push(`reply to ${repliedTo}`);
  if (message.edited_timestamp) header.push("edited");
  if (where) header.push(`in ${where(message.channel_id)}`);
  const body = [
    ...(message.content ? message.content.split("\n") : []),
    ...message.attachments.map((file) => `attachment: ${file.filename} ${file.url ?? "(expired)"}`),
  ];
  return [header.join(" · "), ...body.map((line) => `  ${line}`)].join("\n") + "\n";
}

const MESSAGE_CHANNEL_SUFFIX: Record<number, string> = {
  [ChannelType.GUILD_TEXT]: "",
  [ChannelType.GUILD_ANNOUNCEMENT]: " (announcements)",
  [ChannelType.GUILD_VOICE]: " (voice)",
  [ChannelType.GUILD_STAGE_VOICE]: " (stage)",
};

function newestFirst(a: Channel, b: Channel): number {
  const last = (channel: Channel) => (channel.last_message_id ? BigInt(channel.last_message_id) : -1n);
  // Snowflakes need BigInt to compare exactly. Sorting reads only the sign of
  // the result, and Number() keeps the sign of a BigInt.
  return Number(last(b) - last(a));
}

/**
 * Lists direct messages (newest activity first) and, for each guild, the
 * channels that hold messages (in sidebar order), each with its ID.
 */
export function formatConversations(directMessages: Channel[], guilds: { guild: Guild; channels: Channel[] }[]): string {
  const rows = (channels: Channel[], label: (channel: Channel) => string) =>
    channels.map((channel) => `  ${channel.id}  ${label(channel)}`);
  const sections = [["Direct messages", ...rows([...directMessages].sort(newestFirst), describeChannel)]];
  for (const { guild, channels } of guilds) {
    const messageChannels = channels
      .filter((channel) => channel.type in MESSAGE_CHANNEL_SUFFIX)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    sections.push([
      `${guild.name} (guild ${guild.id})`,
      ...rows(messageChannels, (channel) => `#${channel.name}${MESSAGE_CHANNEL_SUFFIX[channel.type]}`),
    ]);
  }
  return sections.map((lines) => lines.join("\n")).join("\n\n") + "\n";
}
