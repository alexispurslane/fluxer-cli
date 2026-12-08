---
id: fc-qtse
status: closed
deps: [fc-3kof]
links: []
created: 2026-12-08T01:30:10Z
type: task
priority: 2
assignee: Alexis Purslane
parent: fc-ss04
---
# Test hardening: coverage and mutation testing

Coverage via bun test --coverage; mutation testing with a tool that runs bun test.


## Notes

**2026-12-08T02:21:19Z**

Result (2026-12-07): bun test 110 tests, src line and function coverage 100%. Stryker 10: score 100.00%, 474 killed, 5 timeout (infinite retry loops), 0 survived, 0 no coverage, 66 ignored with a reason in each disable comment (48 of them in the help text block of cli.ts). The suite went from about 4 s to 1.7 s, because the retry pause is now a parameter of createFluxerApi that tests record instead of sleeping, and a Stryker run went from about 10 min to about 2 min. Flakiness: full suite 20 of 20 twice, api tests alone 50 of 50, property, nonce and ordering tests alone 30 of 30. No soak: the CLI is not a long-running system.
