// Test utility: runs the CLI in-process against a fixture desktop store that
// points at a fake Fluxer server.
import { join } from "node:path";
import { run } from "../../src/cli";
import { ALICE, type FixtureAccount, tempDir, writeStore } from "./fixture-store";
import { type FakeFluxer, startFakeFluxer } from "./fake-fluxer";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CliHarness {
  fluxer: FakeFluxer;
  storePath: string;
  /** Runs `fluxer-cli <args>` with `stdin` as standard input. */
  cli(args: string[], stdin?: string): Promise<CliResult>;
  stop(): void;
}

/** Starts a fake Fluxer and a store whose signed-in account (Alice by default) points at it. */
export function startHarness(account: FixtureAccount = ALICE): CliHarness {
  const fluxer = startFakeFluxer();
  const dir = tempDir();
  const storePath = join(dir.path, "desktop-app-store.sqlite3");
  const signedIn = { ...account, apiEndpoint: fluxer.apiBase, apiPublicEndpoint: fluxer.apiBase };
  writeStore(storePath, [signedIn], signedIn);
  return {
    fluxer,
    storePath,
    async cli(args, stdin = "") {
      let stdout = "";
      let stderr = "";
      const code = await run(args, {
        env: { HOME: dir.path, FLUXER_DESKTOP_STORE: storePath },
        stdin: async () => stdin,
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      });
      return { code, stdout, stderr };
    },
    stop() {
      fluxer.stop();
      dir.cleanup();
    },
  };
}
