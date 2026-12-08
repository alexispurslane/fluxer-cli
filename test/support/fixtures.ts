// Test utility: Fluxer API objects with every documented field, so the CLI is
// tested against the real response shapes (docs.fluxer.app, 2026-12).

export interface PartialUser {
  id: string;
  username: string;
  discriminator: string;
  global_name: string | null;
  avatar: string | null;
  avatar_color: number | null;
  flags: number;
  bot?: boolean;
}

export function user(id: string, username: string, globalName: string | null = null): PartialUser {
  return { id, username, discriminator: "0001", global_name: globalName, avatar: null, avatar_color: null, flags: 0 };
}

export function attachment(id: string, filename: string, url: string | null) {
  return {
    id,
    filename,
    title: null,
    description: null,
    content_type: "image/png",
    content_hash: null,
    size: 1024,
    url,
    proxy_url: url,
    width: 64,
    height: 64,
    flags: 0,
    expires_at: null,
  };
}

export interface MessageFields {
  id: string;
  channel_id: string;
  author: PartialUser;
  content: string;
  timestamp: string;
  edited_timestamp?: string | null;
  attachments?: ReturnType<typeof attachment>[];
  message_reference?: { channel_id: string; message_id?: string; guild_id?: string; type: number };
}

export function message(fields: MessageFields) {
  return {
    type: 0,
    flags: 0,
    edited_timestamp: null,
    pinned: false,
    mention_everyone: false,
    tts: false,
    mentions: [],
    mention_roles: [],
    embeds: [],
    attachments: [],
    stickers: [],
    ...fields,
  };
}

export function dmChannel(id: string, recipients: PartialUser[], lastMessageId: string | null, name?: string) {
  return {
    id,
    type: recipients.length > 1 || name ? 3 : 1,
    ...(name ? { name } : {}),
    last_message_id: lastMessageId,
    recipients,
    owner_id: recipients.length > 1 ? recipients[0]!.id : undefined,
  };
}

export function guildChannel(id: string, guildId: string, type: number, name: string, position: number) {
  return {
    id,
    type,
    guild_id: guildId,
    name,
    topic: null,
    position,
    parent_id: null,
    last_message_id: null,
    permission_overwrites: [],
    nsfw: false,
    rate_limit_per_user: 0,
  };
}

export function guild(id: string, name: string) {
  return {
    id,
    name,
    icon: null,
    banner: null,
    splash: null,
    owner_id: "1450000000000000009",
    features: [],
    verification_level: 0,
    default_message_notifications: 0,
    explicit_content_filter: 0,
    nsfw_level: 0,
    system_channel_id: null,
    rules_channel_id: null,
    afk_channel_id: null,
    afk_timeout: 300,
  };
}
