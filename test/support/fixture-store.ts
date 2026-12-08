// Test utility: builds a desktop-app-store.sqlite3 with the same schema and
// record shape as the Fluxer desktop app (desktop build 2026.1129).
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface FixtureAccount {
  userId: string;
  token: string;
  username: string;
  apiEndpoint: string;
  /** The public API endpoint. Null leaves the field out, as some records do. */
  apiPublicEndpoint: string | null;
  /** Milliseconds since the epoch, as the desktop app stores it. */
  lastActive: number;
  isValid?: boolean;
}

const SCHEMA = `
CREATE TABLE store_metadata (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
CREATE TABLE accounts (storage_key TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, last_active REAL NOT NULL, record_json TEXT NOT NULL);
CREATE TABLE known_instances (key TEXT PRIMARY KEY NOT NULL, last_used REAL NOT NULL, record_json TEXT NOT NULL);
CREATE TABLE scoped_storage (store TEXT NOT NULL, scope TEXT NOT NULL, entry_key TEXT NOT NULL, value TEXT NOT NULL, updated_at REAL NOT NULL, PRIMARY KEY(store, scope, entry_key));
CREATE INDEX accounts_last_active_idx ON accounts(last_active DESC, storage_key ASC);
CREATE INDEX known_instances_last_used_idx ON known_instances(last_used DESC, key ASC);
CREATE INDEX scoped_storage_scope_idx ON scoped_storage(scope, store, entry_key);
`;

export function storageKey(account: FixtureAccount): string {
  return `${account.apiEndpoint}::${account.userId}`;
}

function recordJson(account: FixtureAccount): string {
  const origin = new URL(account.apiEndpoint).origin;
  return JSON.stringify({
    userId: account.userId,
    token: account.token,
    localStorageData: {},
    lastActive: account.lastActive,
    userData: {
      username: account.username,
      discriminator: "0001",
      globalName: account.username,
      email: `${account.username}@example.test`,
      avatar: null,
    },
    managedStorageData: {},
    isValid: account.isValid ?? true,
    instance: {
      apiEndpoint: account.apiEndpoint,
      ...(account.apiPublicEndpoint === null ? {} : { apiPublicEndpoint: account.apiPublicEndpoint }),
      gatewayEndpoint: "wss://gateway.example.test",
      mediaEndpoint: `${origin}/media`,
      staticCdnEndpoint: `${origin}/static`,
      webAppEndpoint: origin,
      apiCodeVersion: 1,
      features: { self_hosted: true },
    },
    storageKey: storageKey(account),
  });
}

/** Writes a store file at `path`, creating parent directories. */
export function writeStore(path: string, accounts: FixtureAccount[], active?: FixtureAccount): void {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec(SCHEMA);
  const insert = db.prepare(
    "INSERT INTO accounts (storage_key, user_id, last_active, record_json) VALUES (?, ?, ?, ?)",
  );
  for (const account of accounts) {
    insert.run(storageKey(account), account.userId, account.lastActive, recordJson(account));
  }
  if (active) {
    db.prepare(
      "INSERT INTO scoped_storage (store, scope, entry_key, value, updated_at) VALUES ('app', 'global', 'fluxer:auth:active-account-key', ?, ?)",
    ).run(storageKey(active), active.lastActive);
  }
  db.close();
}

/** Sets a file's modification time, in seconds since the epoch. */
export function setModified(path: string, seconds: number): void {
  utimesSync(path, seconds, seconds);
}

/** A fresh temporary directory, removed by the returned cleanup function. */
export function tempDir(): { path: string; cleanup: () => void } {
  const path = mkdtempSync(join(tmpdir(), "fluxer-cli-test-"));
  return { path, cleanup: () => rmSync(path, { recursive: true, force: true }) };
}

export const FLATPAK_STORE = ".var/app/app.fluxer.Fluxer/config/fluxer-distro/desktop-app-store.sqlite3";

export const ALICE: FixtureAccount = {
  userId: "1450000000000000001",
  token: "flx_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  username: "alice",
  apiEndpoint: "https://web.fluxer.example/api",
  apiPublicEndpoint: "https://fluxer.example/api",
  lastActive: 1_796_000_000_000,
};

export const BOB: FixtureAccount = {
  userId: "1450000000000000002",
  token: "flx_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  username: "bob",
  apiEndpoint: "https://web.fluxer.example/api",
  apiPublicEndpoint: "https://fluxer.example/api",
  lastActive: 1_796_500_000_000,
};
