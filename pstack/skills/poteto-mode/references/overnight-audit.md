# Schedule one audit

Get explicit permission for one background read. Confirm the repository, 1 to 10 PR numbers, start time, expiry, private receipt path and recipient. Use timestamps with a UTC offset. This grant does not authorize comments, approval, a merge or a recurring timer.

Use the trusted installed [audit reader](../scripts/overnight-audit.mjs), Node 22.18+ and an operator-provided `GH_TOKEN` with read access to the named repository’s pull requests, checks and commit statuses. Never request a token in chat or put it in a command. No Pi mission, mutable agent role, model or GitHub MCP server is needed. If a trusted installation, read-only credential or process that can stay alive is unavailable, do not arm anything; offer an immediate Babysit `check` instead.

Start one process in the approved long-lived session. Use absolute paths and a private operator-owned receipt directory (mode `0700` on POSIX). In this example, `AT` and `EXPIRY` contain the approved timestamps:

```sh
(umask 077; set -C
 nohup node "$POTETO_SKILL_DIR/scripts/overnight-audit.mjs" --repo OWNER/REPO \
   --at "$AT" --expires "$EXPIRY" --out "$RECEIPT" 42 57 </dev/null >"$RECEIPT.log" 2>&1 &
 echo "Audit PID $!")
```

The reader loads its fixed GitHub query now, reserves a new private receipt file and prints its PID to stderr. A second launch with the same receipt path fails without reading GitHub. Verify the log says `Armed` and names the expected repository and time. A PID alone is not proof of arming. Record the PID and receipt path. Do not install a daemon. To cancel, stop that process. Upgrading does not cancel older pi-subagents schedules. Pause or remove any such schedule under its original grant before starting a replacement. If it is stopped or the host restarts, it does not restart itself. If the host wakes after expiry, it makes no GitHub request.

Read the JSON receipt after exit. It lists each requested PR’s observed head, state, review decisions, check runs and commit statuses. An empty checks list means none were returned, not success. Exit 0 and `complete` mean the reads succeeded, even if CI failed. Exit 1 produces a `partial` or `blocked` receipt with per-PR errors. Exit 2 means the invocation failed. An empty or invalid receipt is not a result. Deliver the snapshot only to the agreed recipient; it is not merge approval.
