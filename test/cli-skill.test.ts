import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { run } from "../src/cli";
import { type CliHarness, startHarness } from "./support/run-cli";

let h: CliHarness;
beforeEach(() => {
  h = startHarness();
});
afterEach(() => h.stop());

describe("skill", () => {
  test("prints an agent skill file with name and description front matter", async () => {
    const result = await h.cli(["skill"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^---\nname: fluxer\ndescription: \S.*\n---\n/);
  });

  test("documents every command that help lists", async () => {
    const help = (await h.cli(["help"])).stdout;
    const skill = (await h.cli(["skill"])).stdout;
    const commands = [...help.matchAll(/^ {2}fluxer-cli (\w+)/gm)].map((match) => match[1]).filter((name) => name !== "help" && name !== "skill");

    expect(commands).toEqual(["whoami", "conversations", "read", "search", "mentions", "send"]);
    for (const command of commands) expect(skill).toContain(`fluxer-cli ${command}`);
  });

  test("needs no desktop store and makes no Fluxer request", async () => {
    let stdout = "";
    const code = await run(["skill"], {
      env: { HOME: "/nonexistent", FLUXER_DESKTOP_STORE: "/nonexistent/store.sqlite3" },
      stdin: async () => "",
      stdout: (text) => {
        stdout += text;
      },
      stderr: () => {},
    });

    expect(code).toBe(0);
    expect(stdout).toContain("name: fluxer");
  });

  test("is listed in help", async () => {
    expect((await h.cli(["help"])).stdout).toContain("fluxer-cli skill");
  });
});
