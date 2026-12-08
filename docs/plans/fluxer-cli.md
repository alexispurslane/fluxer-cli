# fluxer-cli design

`fluxer-cli` reads and sends Fluxer messages as the person who is signed in to the Fluxer desktop app. It is a command-line tool for people and for coding agents. It prints its own agent skill.

## Decisions

These decisions come from the user (2026-12-07):

- A CLI, not an MCP server. `fluxer-cli skill` prints a skill file that teaches an agent to use the CLI.
- Credential: the CLI borrows the desktop app's session token. It reads the token from the app's local store on every run. It has no login flow and no token store of its own.
- REST only. The CLI opens no Gateway WebSocket, so it creates no second live session and does not change presence.
- No send gate. `send` posts the message at once. The shell's own permission prompt is the only gate.
- Personal, low-volume use. Fluxer's guidelines say "Automation is allowed only where Fluxer permits it", and no rule permits or forbids personal automation of your own account. The user accepted that risk.
- TypeScript, compiled with Bun's ahead-of-time compiler (`bun compile`). Built with a Nix flake.

## Facts the design depends on

- The desktop app (Electron) keeps its accounts in `desktop-app-store.sqlite3` in its user-data directory. Table `accounts` has one row for each account. Column `record_json` holds the session token (`flx_` and 36 characters) in plain text, and the instance endpoints (`instance.apiEndpoint`).
- Table `scoped_storage` names the active account: the row with `store = 'app'` and `entry_key = 'fluxer:auth:active-account-key'` holds the `storage_key` of that account as a plain string.
- The user-data directory is `<appData>/<channel directory>`. The channel directory is `fluxer` for the stable channel, with a `-distro` suffix for offline (distribution) builds such as the Flatpak.
- The record has two API endpoints. `instance.apiEndpoint` is the client API of Fluxer's own apps (`https://web.fluxer.app/api`). `instance.apiPublicEndpoint` is the public API, which Fluxer documents as the endpoint "used by bots and other clients" (`https://fluxer.com/api`). The client API host refuses every non-GET request without the web app's `Origin` header (403 `INVALID_API_ORIGIN`), so the CLI uses the public endpoint and falls back to the client endpoint only when the record has no public one.
- The HTTP API accepts a session token as a bare `Authorization: <token>` header. OAuth2 has no message scopes, so the session token is the only way to act as the user.
- A 429 response has `retry_after` (seconds, decimal) in its body and `Retry-After` (whole seconds) as a header.
- The desktop app opens no local API port.

## Systems diagram

```mermaid
flowchart LR
  user[Person or agent] -- argv, stdin --> cli[cli: parse and dispatch]
  cli -- stdout, stderr, exit code --> user
  cli --> commands[commands: one verb each]
  commands --> api[api: authenticated HTTP]
  api -- reads on every request --> session[session: desktop store reader]
  session -- read-only --> store[(desktop-app-store.sqlite3)]
  desktop[Fluxer desktop app] -- writes --> store
  api -- HTTPS /v1 --> server[Fluxer server]
  commands --> format[format: text rendering]
```

| Box | Owns | Flows in its interface |
|---|---|---|
| `session` | The decision of which store file and which account to use | `readSession(env)` returns a `Session` or throws `SessionError` |
| `api` | Authentication, URL layout, retry on 429, error mapping | `request(method, path, options)` returns the parsed body or throws `FluxerApiError` |
| `commands` | The Fluxer calls that each command makes | one function for each command |
| `format` | How messages and conversations look as text | `formatMessages`, `formatConversations` |
| `cli` | Argument syntax, validation, output stream, exit codes | `run(argv, io)` returns the exit code |

There is no stock of state in the CLI. The only stock is the desktop store, and the desktop app owns it. The CLI reads it again on every API request, so a new login in the app takes effect at once.

## Commands

```
fluxer-cli whoami
fluxer-cli conversations
fluxer-cli read <channel-id> [--limit N] [--before ID | --after ID | --around ID]
fluxer-cli search <text> [--guild ID] [--channel ID] [--author ID] [--limit N]
fluxer-cli mentions [--limit N]
fluxer-cli send <channel-id> [text] [--reply-to MESSAGE-ID]
fluxer-cli skill
fluxer-cli help
```

- Every command except `skill` and `help` accepts `--json`, which prints the Fluxer API response as JSON.
- `send` reads the text from standard input when the text argument is absent or `-`.
- `FLUXER_DESKTOP_STORE` names the store file and overrides the default locations.
- Exit code 0 means success, 1 means a Fluxer or session error, and 2 means a usage error.

## Store location

Without `FLUXER_DESKTOP_STORE`, the CLI checks these files and uses the one that changed most recently:

- Flatpak: `~/.var/app/app.fluxer.Fluxer/config/fluxer-distro/desktop-app-store.sqlite3`
- Linux package: `${XDG_CONFIG_HOME:-~/.config}/fluxer/…` and `…/fluxer-distro/…`
- macOS: `~/Library/Application Support/fluxer/…`

## Build

- `nix/bun-aot.nix` pins a Bun canary from npm (`@oven/bun-<platform>@<version>`) by its npm integrity hash. Stable Bun 1.4.5 has no `bun compile`.
- The package runs `bun test`, then `bun compile src/main.ts`. It sets `dontStrip`, because `strip` turns a JIT `bun build --compile` binary back into plain `bun`. AOT binaries survived `strip` in a test, but the flag costs nothing.
- The CLI has no npm dependencies, so the flake needs no dependency fetcher.

## Risks

- Fluxer can treat the CLI as automation it does not permit. Keep use low-volume.
- `bun compile` is experimental and canary-only. `bun build --compile --no-aot` is the fallback.
- The token is plain text in the desktop store. Any process that runs as the user can read it already. The CLI adds no new copy of it.
