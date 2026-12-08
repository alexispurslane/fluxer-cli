#!/usr/bin/env bun
// Entry point: connects `run` to the real process.
import { run } from "./cli";

process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  stdin: () => Bun.stdin.text(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});
