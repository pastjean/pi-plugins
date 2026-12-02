# pstack

A Pi port of [Lauren Tan's pstack](https://github.com/cursor/plugins/tree/41e400932eca14f289e7db717a70455256b6d388/pstack). Give Pi an engineering task; the router picks a playbook, works through its steps, and reports the evidence. The package includes 59 skills and 22 playbooks. It registers no runtime extension.

```sh
pi install ./pstack   # from the pi-plugins checkout
```

Start Pi or run `/reload` in an open session. No model setup is required. Try:

```text
/skill:poteto-mode Fix the stale count after deleting an item. Reproduce it first.
/skill:blast-radius What else could break if we change the cache key?
/skill:poteto-help Which skill should I use to explain a subsystem?
```

[Browse the skills](skills/) or [read the playbooks](skills/poteto-mode/playbooks/). To set model preferences, invoke `/skill:setup-pstack`. On stock Pi, the current session owns the work. For optional workers, install [pi-subagents](https://github.com/nicobailon/pi-subagents) and reload Pi. Try `/skill:poteto-mode Fix the stale count. Delegate implementation to poteto-agent and verify the fix yourself.` The package also supplies `comment-sicko` for read-only comment reviews. Installation alone does not authorize delegation. The [Pi runtime notes](docs/pi.md) describe fallbacks and external-service limits.

To remove this local install, run `pi remove ./pstack` from the same checkout. For clone and migration instructions, see the [repository README](../README.md).

For a bounded overnight PR check, see [Schedule one audit](skills/poteto-mode/references/overnight-audit.md). It runs one authorized, fixed GitHub query per page in a process that waits until the approved time. It needs a read-only GitHub token, not a model or scheduler extension. It does not merge PRs.

## Verify a checkout

```sh
cd pstack
npm test                 # package, playbooks, links and command references
npm run test:install     # install in temporary Pi state and query actual skill commands
```

The package tests need Node.js 22.18+ with native TypeScript support. The install test also needs `pi` on PATH. The install test does not send a model prompt. Individual skills can require other tools, such as Bun for the PR watcher or a Java runtime and TLC for model checking. Install only what your workflow needs. For statechart on Node 26, use 26.13.1 or later; 26.12.0 prints a spurious loader diagnostic for certain invalid views. See [statechart runtime notes](skills/statechart/scripts/README.md).

Statechart also includes the Lean 4 proof checker and corpus from [Cursor pstack 0.15.50](https://github.com/cursor/plugins/tree/43fc4fd50d73f4f32cca95cf8563a4c7b24b80c9/pstack/skills/statechart). Try `/skill:statechart Show the proof of main in Example.lean` with a trusted proof file. The [statechart skill](skills/statechart/SKILL.md) documents toolchains and exit codes.

The original port was derived from upstream commit `41e400932eca14f289e7db717a70455256b6d388`. Distributed under the [MIT license](LICENSE). This is an independent port, not an official Cursor plugin.
