// The fields of Fluxer API objects that fluxer-cli reads. The API sends more;
// --json output passes the full objects through unchanged.

export interface User {
  id: string;
  username: string;
  global_name: string | null;
}

/** Channel types from docs.fluxer.app/http-api/channels#channel-types. */
export const ChannelType = {
  GUILD_TEXT: 0,
  DM: 1,
  GUILD_VOICE: 2,
  GROUP_DM: 3,
  GUILD_ANNOUNCEMENT: 5,
  GUILD_STAGE_VOICE: 13,
  DM_PERSONAL_NOTES: 999,
} as const;

export interface Channel {
  id: string;
  type: number;
  guild_id?: string;
  name?: string;
  position?: number;
  last_message_id?: string | null;
  recipients?: User[];
}

export interface Guild {
  id: string;
  name: string;
}

export interface Attachment {
  filename: string;
  url: string | null;
}

export interface Message {
  id: string;
  channel_id: string;
  author: User;
  content: string;
  timestamp: string;
  edited_timestamp: string | null;
  attachments: Attachment[];
  message_reference?: { channel_id: string; message_id?: string; type: number };
}

export interface SearchResult {
  messages: Message[];
  channels: Channel[];
  total: number;
}

/** Fluxer's answer to a search whose index isn't ready yet. */
export interface SearchIndexing {
  indexing: true;
}
