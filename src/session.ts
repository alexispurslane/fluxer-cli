// Reads the account that the Fluxer desktop app is signed in to, from the
// app's local store. The desktop app owns that store. This module only reads
// it, and it reads it again on every call, so a new sign-in takes effect at
// once.
import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The account signed in to the Fluxer desktop app. */
export interface Session {
  /** The session token (`flx_…`). The API takes it as a bare `Authorization` header. */
  token: string;
  /** The instance's API base URL without the `/v1` version prefix, such as `https://fluxer.com/api` (the public API endpoint). */
  apiBase: string;
  /** The account's user ID (a snowflake, as a decimal string). */
  userId: string;
  username: string;
  /** The desktop store file that the session came from. */
  storePath: string;
}

/** The environment variables that decide where the desktop store is. */
export interface SessionEnv {
  HOME?: string;
  XDG_CONFIG_HOME?: string;
  /** A store file path that replaces the default locations. */
  FLUXER_DESKTOP_STORE?: string;
}

/** The desktop store is missing, or it has no usable account. The message tells a person what to do. */
export class SessionError extends Error {
  // Stryker disable next-line StringLiteral: no code reads the error name, and run() prints only the message.
  override name = "SessionError";
}

/**
 * Returns the account that the Fluxer desktop app is signed in to.
 *
 * The store is the file that `env.FLUXER_DESKTOP_STORE` names. Without it,
 * the store is the most recently changed of the files that the known desktop
 * installs write on `platform` (Flatpak, Linux packages, macOS). In the store,
 * the account is the one that the app marks active, or else the one that was
 * active most recently.
 *
 * Throws `SessionError` when no store exists, when no account is signed in,
 * or when the app marked the session invalid.
 */
export function readSession(env: SessionEnv, platform: NodeJS.Platform = process.platform): Session {
  const storePath = locateStore(env, platform);
  const record = readAccountRecord(storePath);
  return sessionFromRecord(record, storePath);
}

const STORE_FILE = "desktop-app-store.sqlite3";

// The desktop app keeps its data in <appData>/<channel directory>. The stable
// channel uses "fluxer", and offline (distribution) builds such as the
// Flatpak add "-distro". Fluxer ships no distribution build for macOS.
function defaultStorePaths(env: SessionEnv, platform: NodeJS.Platform): string[] {
  const home = env.HOME ?? homedir();
  if (platform === "darwin") {
    const appData = join(home, "Library", "Application Support");
    return [join(appData, "fluxer", STORE_FILE)];
  }
  const config = env.XDG_CONFIG_HOME || join(home, ".config");
  return [
    join(home, ".var/app/app.fluxer.Fluxer/config/fluxer-distro", STORE_FILE),
    join(config, "fluxer", STORE_FILE),
    join(config, "fluxer-distro", STORE_FILE),
  ];
}

function locateStore(env: SessionEnv, platform: NodeJS.Platform): string {
  const override = env.FLUXER_DESKTOP_STORE;
  if (override) {
    if (!existsSync(override)) {
      throw new SessionError(`FLUXER_DESKTOP_STORE names ${override}, but that file does not exist.`);
    }
    return override;
  }
  const candidates = defaultStorePaths(env, platform);
  const newest = candidates
    .filter((path) => existsSync(path))
    .map((path) => ({ path, modified: statSync(path).mtimeMs }))
    .sort((a, b) => b.modified - a.modified)[0];
  if (!newest) {
    throw new SessionError(
      [
        "No Fluxer desktop store found. Searched:",
        ...candidates.map((path) => `  ${path}`),
        "Sign in to the Fluxer desktop app, or set FLUXER_DESKTOP_STORE to its desktop-app-store.sqlite3.",
      ].join("\n"),
    );
  }
  return newest.path;
}

// The fields of accounts.record_json that the CLI uses.
interface AccountRecord {
  userId?: unknown;
  token?: unknown;
  isValid?: unknown;
  userData?: { username?: unknown };
  instance?: { apiEndpoint?: unknown; apiPublicEndpoint?: unknown };
}

function readAccountRecord(storePath: string): AccountRecord {
  try {
    return queryAccountRecord(storePath);
  } catch (error) {
    if (error instanceof SessionError) throw error;
    // A file that is not a SQLite database, a store without the expected
    // tables, or a record that is not JSON.
    const reason = error instanceof Error ? error.message : String(error);
    throw new SessionError(`Cannot read the Fluxer desktop store ${storePath}: ${reason}`);
  }
}

function queryAccountRecord(storePath: string): AccountRecord {
  // using closes the store when the function returns or throws.
  // Stryker disable next-line BooleanLiteral,ObjectLiteral: the CLI only reads, so a read-write open behaves the same. readonly guards against a future write.
  using db = new Database(storePath, { readonly: true });
  // The desktop app writes with a rollback journal, so a read can meet a
  // write lock. Wait for it instead of failing.
  db.exec("PRAGMA busy_timeout = 2000");
  const active = db
    .query<{ value: string }, []>(
      "SELECT value FROM scoped_storage WHERE store = 'app' AND entry_key = 'fluxer:auth:active-account-key'",
    )
    .get();
  const byKey = db.query<{ record_json: string }, [string]>("SELECT record_json FROM accounts WHERE storage_key = ?");
  const mostRecent = db.query<{ record_json: string }, []>(
    "SELECT record_json FROM accounts ORDER BY last_active DESC LIMIT 1",
  );
  const row = (active ? byKey.get(active.value) : null) ?? mostRecent.get();
  if (!row) {
    throw new SessionError(`No account is signed in to the Fluxer desktop app (store: ${storePath}). Sign in to the app first.`);
  }
  return JSON.parse(row.record_json) as AccountRecord;
}

function sessionFromRecord(record: AccountRecord, storePath: string): Session {
  const username = record.userData?.username;
  if (record.isValid === false) {
    throw new SessionError(`The Fluxer desktop app marked the session of ${String(username)} as invalid. Open the app and sign in again.`);
  }
  const token = record.token;
  // Fluxer documents the public API (api_public) as the endpoint "used by bots
  // and other clients". The client API host of fluxer.com refuses non-GET
  // requests that lack the web app's Origin header.
  const publicEndpoint = record.instance?.apiPublicEndpoint;
  const apiEndpoint = typeof publicEndpoint === "string" ? publicEndpoint : record.instance?.apiEndpoint;
  const userId = record.userId;
  if (typeof token !== "string" || typeof apiEndpoint !== "string" || typeof userId !== "string" || typeof username !== "string") {
    throw new SessionError(`The account record in ${storePath} has no token, API endpoint or user. The desktop app's store format may have changed.`);
  }
  return { token, apiBase: apiEndpoint.replace(/\/$/, ""), userId, username, storePath };
}
