import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readSession, SessionError } from "../src/session";
import { ALICE, BOB, FLATPAK_STORE, setModified, tempDir, writeStore } from "./support/fixture-store";

let home: { path: string; cleanup: () => void };
beforeEach(() => {
  home = tempDir();
});
afterEach(() => home.cleanup());

const at = (relative: string) => join(home.path, relative);

function messageOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the action to throw");
}

describe("readSession", () => {
  test("reads the token, API base, user ID and username of the signed-in desktop account", () => {
    writeStore(at(FLATPAK_STORE), [ALICE], ALICE);

    const session = readSession({ HOME: home.path }, "linux");

    expect(session).toEqual({
      token: "flx_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      apiBase: "https://fluxer.example/api",
      userId: "1450000000000000001",
      username: "alice",
      storePath: at(FLATPAK_STORE),
    });
  });

  // Fluxer documents api_public as the base URL "used by bots and other
  // clients". Its client API host (api_client) refuses non-GET requests
  // without the web app's Origin header.
  test("talks to the instance's public API endpoint, not the endpoint of Fluxer's own apps", () => {
    writeStore(at(FLATPAK_STORE), [ALICE], ALICE);

    expect(readSession({ HOME: home.path }, "linux").apiBase).toBe("https://fluxer.example/api");
  });

  test("falls back to the client API endpoint when the record has no public endpoint", () => {
    const older = { ...ALICE, apiPublicEndpoint: null };
    writeStore(at(FLATPAK_STORE), [older], older);

    expect(readSession({ HOME: home.path }, "linux").apiBase).toBe("https://web.fluxer.example/api");
  });

  test("uses the account that the desktop app marks active, even when another was active more recently", () => {
    writeStore(at(FLATPAK_STORE), [ALICE, BOB], ALICE);

    expect(readSession({ HOME: home.path }, "linux").username).toBe("alice");
  });

  test("uses the most recently active account when the store marks none active", () => {
    writeStore(at(FLATPAK_STORE), [ALICE, BOB]);

    expect(readSession({ HOME: home.path }, "linux").username).toBe("bob");
  });

  test("reads the file that FLUXER_DESKTOP_STORE names instead of the default locations", () => {
    writeStore(at(FLATPAK_STORE), [ALICE], ALICE);
    writeStore(at("elsewhere/store.sqlite3"), [BOB], BOB);

    const session = readSession({ HOME: home.path, FLUXER_DESKTOP_STORE: at("elsewhere/store.sqlite3") }, "linux");

    expect(session.username).toBe("bob");
  });

  test("finds the store of a Linux package install under XDG_CONFIG_HOME", () => {
    writeStore(at("xdg/fluxer/desktop-app-store.sqlite3"), [ALICE], ALICE);

    expect(readSession({ HOME: home.path, XDG_CONFIG_HOME: at("xdg") }, "linux").username).toBe("alice");
  });

  test("looks in ~/.config when XDG_CONFIG_HOME is unset", () => {
    writeStore(at(".config/fluxer-distro/desktop-app-store.sqlite3"), [ALICE], ALICE);

    expect(readSession({ HOME: home.path }, "linux").username).toBe("alice");
  });

  // The Flatpak store is the first location searched. Both orders matter: a
  // search that took the first store found would pass the first case only.
  test.each([
    { newest: "the first location searched", flatpakSeconds: 2_000_000_000, packageSeconds: 1_000_000_000, user: "alice" },
    { newest: "a later location", flatpakSeconds: 1_000_000_000, packageSeconds: 2_000_000_000, user: "bob" },
  ])("uses the store that changed most recently when several installs exist ($newest)", ({ flatpakSeconds, packageSeconds, user }) => {
    writeStore(at(FLATPAK_STORE), [ALICE], ALICE);
    writeStore(at(".config/fluxer/desktop-app-store.sqlite3"), [BOB], BOB);
    setModified(at(FLATPAK_STORE), flatpakSeconds);
    setModified(at(".config/fluxer/desktop-app-store.sqlite3"), packageSeconds);

    expect(readSession({ HOME: home.path }, "linux").username).toBe(user);
  });

  test("finds the macOS store under Application Support", () => {
    writeStore(at("Library/Application Support/fluxer/desktop-app-store.sqlite3"), [ALICE], ALICE);

    expect(readSession({ HOME: home.path }, "darwin").username).toBe("alice");
  });

  test("lists every location it searched when no store exists", () => {
    const read = () => readSession({ HOME: home.path, XDG_CONFIG_HOME: at("xdg") }, "linux");

    expect(read).toThrow(SessionError);
    expect(read).toThrow(at(FLATPAK_STORE));
    expect(read).toThrow(at("xdg/fluxer/desktop-app-store.sqlite3"));
    expect(read).toThrow(at("xdg/fluxer-distro/desktop-app-store.sqlite3"));
  });

  test("puts each searched location on its own line and says how to name the store", () => {
    const lines = messageOf(() => readSession({ HOME: home.path, XDG_CONFIG_HOME: at("xdg") }, "linux")).split("\n");

    expect(lines[0]).toMatch(/^No Fluxer desktop store found/);
    expect(lines).toContain(`  ${at(FLATPAK_STORE)}`);
    expect(lines).toContain(`  ${at("xdg/fluxer/desktop-app-store.sqlite3")}`);
    expect(lines.at(-1)).toMatch(/set FLUXER_DESKTOP_STORE/);
  });

  test("names the missing file when FLUXER_DESKTOP_STORE points nowhere", () => {
    writeStore(at(FLATPAK_STORE), [ALICE], ALICE);
    const read = () => readSession({ HOME: home.path, FLUXER_DESKTOP_STORE: at("missing.sqlite3") }, "linux");

    expect(read).toThrow(SessionError);
    expect(read).toThrow(at("missing.sqlite3"));
    expect(read).toThrow(/does not exist/);
  });

  test("reports that no one is signed in when the store has no accounts", () => {
    writeStore(at(FLATPAK_STORE), []);

    expect(() => readSession({ HOME: home.path }, "linux")).toThrow(/^No account is signed in/);
  });

  test.each([
    ["a token", ["$.token"]],
    ["a user ID", ["$.userId"]],
    ["user data", ["$.userData"]],
    ["a username", ["$.userData.username"]],
    ["instance data", ["$.instance"]],
    ["an API endpoint", ["$.instance.apiEndpoint", "$.instance.apiPublicEndpoint"]],
  ])("reports an account record without %s as a changed store format", (_missing, fields) => {
    writeStore(at(FLATPAK_STORE), [ALICE], ALICE);
    const db = new Database(at(FLATPAK_STORE));
    db.run(`UPDATE accounts SET record_json = json_remove(record_json, ${fields.map((field) => `'${field}'`).join(", ")})`);
    db.close();
    const read = () => readSession({ HOME: home.path }, "linux");

    expect(read).toThrow(SessionError);
    expect(read).toThrow(/store format may have changed/);
  });

  test("removes a trailing slash from the API endpoint, so request paths join cleanly", () => {
    const slashed = { ...ALICE, apiPublicEndpoint: "https://fluxer.example/api/" };
    writeStore(at(FLATPAK_STORE), [slashed], slashed);

    expect(readSession({ HOME: home.path }, "linux").apiBase).toBe("https://fluxer.example/api");
  });

  test("reports a file that is not a Fluxer desktop store as a session error that names the file", () => {
    const path = at("not-a-store.sqlite3");
    new Database(path, { create: true }).close();
    const read = () => readSession({ HOME: home.path, FLUXER_DESKTOP_STORE: path }, "linux");

    expect(read).toThrow(SessionError);
    expect(read).toThrow(path);
  });

  test("asks for a new sign-in when the desktop app marked the session invalid", () => {
    const expired = { ...ALICE, isValid: false };
    writeStore(at(FLATPAK_STORE), [expired], expired);

    expect(() => readSession({ HOME: home.path }, "linux")).toThrow(/sign in again/i);
  });
});
