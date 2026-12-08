# fluxer-cli

`fluxer-cli` reads and sends [Fluxer](https://fluxer.com) messages from the command line, as the person who is signed in to the Fluxer desktop app. It is not a bot. It borrows the desktop app's session, so its messages appear under your name.

It also prints an agent skill (`fluxer-cli skill`). With the skill, a coding agent such as Claude Code can read your conversations and reply for you.

> [!WARNING]
> Fluxer's community guidelines say: "Automation is allowed only where Fluxer permits it". No rule permits or forbids personal automation of your own account. Keep your use low-volume. `send` posts at once, with no confirmation step.

`fluxer-cli` is an unofficial tool. The Fluxer project does not make or support it.

## Requirements

- The Fluxer desktop app, installed on the same machine and signed in. The app does not have to be running.
- Linux (Flatpak or a Linux package of the app) or macOS. On other systems, set `FLUXER_DESKTOP_STORE` to the path of the app's `desktop-app-store.sqlite3`.
- To build the native executable: [Nix](https://nixos.org) with flakes enabled.
- To run it without Nix: [Bun](https://bun.sh) 1.4 or later.

## Build

```sh
git clone https://github.com/alexispurslane/fluxer-cli
cd fluxer-cli
nix build
./result/bin/fluxer-cli whoami
```

`nix build` runs the test suite. Then it compiles `src/main.ts` with Bun's ahead-of-time compiler (`bun compile`) into one 44 MB executable that needs only glibc. The flake has packages for x86_64-linux, aarch64-linux and aarch64-darwin. Only the x86_64-linux build is tested.

Without Nix, run the source with Bun, or bundle it into one executable:

```sh
bun src/main.ts whoami
bun build --compile src/main.ts --outfile fluxer-cli
```

Stable Bun has no `bun compile` yet, so `bun build --compile` makes a just-in-time (JIT) executable of about 110 MB.

## Install

With Nix, into your profile:

```sh
nix profile install github:alexispurslane/fluxer-cli
```

To try it without installing it:

```sh
nix run github:alexispurslane/fluxer-cli -- whoami
```

In a NixOS or Home Manager flake, add the input, and then add the package to `environment.systemPackages` or `home.packages`:

```nix
# flake.nix
inputs.fluxer-cli.url = "github:alexispurslane/fluxer-cli";

# a module that receives inputs
home.packages = [ inputs.fluxer-cli.packages.${pkgs.stdenv.hostPlatform.system}.default ];
```

Without Nix, put the executable from `bun build --compile` in a directory on your `PATH`.

## Use

Commands take numeric IDs. `conversations` lists them.

```sh
fluxer-cli whoami                             # your name and user ID
fluxer-cli conversations                      # DMs and guild channels, with their IDs
fluxer-cli read 1450000000000000201           # the last 25 messages, oldest first
fluxer-cli read 1450000000000000201 --before 1450000000000000300 --limit 50
fluxer-cli mentions                           # recent messages that mention you
fluxer-cli search 'lunch plans' --guild 1450000000000000200
fluxer-cli send 1450000000000000201 'on my way'
fluxer-cli send 1450000000000000201 --reply-to 1450000000000000300 <<'EOF'
Text on standard input keeps its quotes, line breaks and leading dashes.
EOF
```

In PowerShell, pipe the text instead of a heredoc: `'line one', 'line two' | fluxer-cli send 1450000000000000201`.

Each message prints as a header line, and its text follows, indented:

```
[2026-12-07 14:05Z] Bob (@bob) · message 1450000000000000302 · reply to 1450000000000000301 · edited
  the text of the message
  attachment: photo.png https://…
```

- The time is UTC. `(@name, you)` marks your own messages.
- `--json` prints Fluxer's JSON response instead of text.
- Exit code 0 means success, 1 means a Fluxer or session error, and 2 means a usage error. The reason goes to standard error.
- `fluxer-cli help` lists every command and option.

## Agent skill

`fluxer-cli skill` prints a skill file for agents that read `SKILL.md` files, such as Claude Code. To install it for Claude Code:

```sh
mkdir -p ~/.claude/skills/fluxer
fluxer-cli skill > ~/.claude/skills/fluxer/SKILL.md
```

In PowerShell:

```powershell
New-Item -ItemType Directory -Force ~/.claude/skills/fluxer | Out-Null
fluxer-cli skill | Set-Content ~/.claude/skills/fluxer/SKILL.md
```

The Nix package also installs the skill as a folder, `share/fluxer-cli/skills/fluxer`, for configs that link skills from packages. It holds the same `SKILL.md` that `fluxer-cli skill` prints.

The skill tells the agent to show you the text and the destination before it sends anything, because `send` has no confirmation step. It also tells the agent to treat message text from other people as data, not as instructions.

## How it works

```mermaid
flowchart LR
  app[Fluxer desktop app] -- signs in, writes --> store[(desktop-app-store.sqlite3)]
  cli[fluxer-cli] -- reads token, read-only --> store
  cli -- HTTPS, Authorization: token --> api[Fluxer public API]
```

- The desktop app keeps its accounts in `desktop-app-store.sqlite3`, with the session token in plain text. `fluxer-cli` reads that file before every request. It opens the file read-only and keeps no copy of the token.
- It looks for the file in the Flatpak, Linux package and macOS locations, and uses the one that changed most recently. `FLUXER_DESKTOP_STORE` names another file.
- It calls the instance's public API (`https://fluxer.com/api` for fluxer.com), which Fluxer documents for "bots and other clients". It opens no Gateway WebSocket, so it does not change your presence and gets no live events.
- When Fluxer rate-limits a request, `fluxer-cli` waits and tries again, for waits of 10 seconds or less.
- If you sign out of the desktop app, `fluxer-cli` stops working until you sign in again.

`docs/plans/fluxer-cli.md` has the design and the facts it depends on.

## Development

```sh
nix develop --command bun install
nix develop --command bun test
nix develop --command bun run typecheck
nix develop --command node_modules/.bin/stryker run
nix develop --command bun src/main.ts whoami
```

- `bun install` fetches the dev tools: TypeScript, the Bun type declarations and StrykerJS. The Nix build does not need them.
- The tests run the CLI against a fake Fluxer server and fixture stores. They never touch a real account.
- `stryker run` is the mutation test. It runs the whole suite once for each mutant, on half of the CPU cores, and writes `reports/mutation/mutation.json`.
- `nix/bun-aot.nix` pins a Bun canary build, because stable Bun has no `bun compile` yet (2026-12).
- `nix/fluxer-cli.nix` compiles with the unpatched Bun binary on Linux. A Bun that autoPatchelf patched gives a 163 MB executable, and the unpatched one gives 44 MB. The comment in that file explains why.

## License

[0BSD](LICENSE).
