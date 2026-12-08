# fluxer-cli

`fluxer-cli` reads and sends [Fluxer](https://fluxer.com) messages as the person who is signed in to the Fluxer desktop app. It is not a bot. It borrows the desktop app's session, so its messages appear under your name.

It also prints an agent skill (`fluxer-cli skill`), so a coding agent can use it.

> [!WARNING]
> Fluxer's community guidelines say: "Automation is allowed only where Fluxer permits it". No rule permits or forbids personal automation of your own account. Keep use low-volume. `send` posts at once, with no confirmation.

## Install

The flake builds one native executable with Bun's ahead-of-time compiler.

```powershell
nix profile install ~/Development/fluxer-cli
fluxer-cli whoami
```

To run it without installing it:

```powershell
nix run ~/Development/fluxer-cli -- conversations
```

## Use

```powershell
fluxer-cli conversations                      # DMs and guild channels, with IDs
fluxer-cli read 1450000000000000201           # the last 25 messages, oldest first
fluxer-cli read 1450000000000000201 --before 1450000000000000300 --limit 50
fluxer-cli mentions                           # recent messages that mention you
fluxer-cli search 'lunch plans' --guild 1450000000000000200
fluxer-cli send 1450000000000000201 'on my way'
'line one', 'line two' | fluxer-cli send 1450000000000000201 --reply-to 1450000000000000300
```

- Commands take numeric IDs. `conversations` lists them.
- `--json` prints Fluxer's JSON response instead of text.
- Exit code 0 means success, 1 means a Fluxer or session error, and 2 means a usage error.
- `fluxer-cli help` lists every command and option.

## Agent skill

`fluxer-cli skill` prints a skill file for agents that read `SKILL.md` files, such as Claude Code. To install it for Claude Code:

```powershell
New-Item -ItemType Directory -Force ~/.claude/skills/fluxer | Out-Null
fluxer-cli skill | Set-Content ~/.claude/skills/fluxer/SKILL.md
```

## How it works

- The Fluxer desktop app keeps its accounts in `desktop-app-store.sqlite3`, with the session token in plain text. `fluxer-cli` reads that file on every request. It opens the file read-only and keeps no copy of the token.
- It looks for the file in the Flatpak, Linux package and macOS locations, and uses the one that changed most recently. Set `FLUXER_DESKTOP_STORE` to use another file.
- It calls the instance's public API (`https://fluxer.com/api` for fluxer.com), which Fluxer documents for "bots and other clients". It opens no Gateway WebSocket, so it does not change your presence.
- When Fluxer rate-limits a request, `fluxer-cli` waits and retries for limits of 10 seconds or less.
- If you sign out of the desktop app, `fluxer-cli` stops working until you sign in again.

`docs/plans/fluxer-cli.md` has the design and the facts it depends on.

## Development

```powershell
nix develop --command bun install
nix develop --command bun test
nix develop --command bun run typecheck
nix develop --command node_modules/.bin/stryker run
nix develop --command bun src/main.ts whoami
nix build
```

- `bun install` fetches the dev tools: TypeScript, the Bun type declarations and StrykerJS. The Nix build doesn't need them.
- `stryker run` is the mutation test. It runs the whole suite once for each mutant, on half of the CPU cores, and writes `reports/mutation/mutation.json`.

- `nix/bun-aot.nix` pins a Bun canary build, because stable Bun has no `bun compile` yet (2026-12).
- `nix/fluxer-cli.nix` compiles with the unpatched Bun binary on Linux. A Bun that autoPatchelf patched gives a 163 MB executable, and the unpatched one gives 44 MB. The comment in that file explains why.
- The x86_64-linux build is tested. The aarch64-linux and aarch64-darwin builds are not tested.

## License

AGPL-3.0-or-later, the same license as Fluxer.
