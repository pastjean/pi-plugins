# Schedule one audit

On stock Pi, run Babysit in `check` mode now. Do not promise a wakeup. To schedule a later check you need [pi-subagents missions and schedules](https://github.com/nicobailon/pi-subagents/blob/main/docs/missions.md), a project Pi session that will remain open (or an existing authorized scheduler driving `schedule.run-due`), and a configured [GitHub MCP server](https://github.com/github/github-mcp-server) named `github` exposing `pull_request_read` to background children. Do not install a daemon, enable a provider, or ask for tokens in chat. If a prerequisite is missing, report the block.

1. Obtain permission for one background read-only check. Confirm the project cwd, `OWNER/REPO`, 1 to 10 PR numbers, local time and timezone, expiry and model cost. Agree to who will receive the report. This does not authorize pushing, merging or a recurring timer. Check the effective `pstack-pr-auditor` is the package role, with only `mcp:github/pull_request_read` and no write or shell tools; stop on an unexpected override.
2. Resolve `workflow` to the absolute path of the bundled [overnight-audit.js](../scripts/overnight-audit.js). Call `subagent({action: "validate", cwd, workflow})` first. Use `mission.list` and `schedule.list` in this cwd to check for an existing grant. Reuse a matching mission and live schedule instead of arming a duplicate. If none exists, call `subagent({action: "mission.create", cwd, options: {mission: {title: "Overnight PR audit", objective: "Read the approved PR queue once"}}})`. Record the returned mission ID.
3. Set `at` to the approved timestamp with UTC offset and `expiresAt` to the later expiry in milliseconds since the Unix epoch. Use a unique schedule ID for this grant. Do not store secrets in args. Arm the one-shot timer:

   ```js
   subagent({ action: "schedule.create", id, cwd, workflow,
     args: { repository, prs, expiresAt },
     options: { at, missionId, catchUp: "latest" } })
   ```

4. Read back `schedule.show` in this cwd. Confirm its time, one-shot target, catch-up policy and mission. A late poll can run the audit once before expiry. At or after expiry the workflow rejects the grant before it launches a child. Give the operator both IDs. A saved schedule is not evidence the check ran. If creation failed after mission creation, report that the mission exists but nothing is scheduled.
5. Recover with `mission.show` and `schedule.history`, then inspect the `overnightAudit` mission receipt and its child run ID. `partial` and `blocked` receipts list the unread PRs and fail the audit. `complete` means all requested sources were read, not that CI passed. If launch or output validation failed, there may be no new receipt; check the run ID before using one. Report only the observed heads; do not reuse the snapshot as merge approval.
6. To cancel, pause or delete the pending schedule first. If it has fired, stop the active run separately, then close the mission and confirm the schedule is inactive. Closing a mission alone does not cancel a timer.
