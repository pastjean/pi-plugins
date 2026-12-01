// pi-subagents workflow body. The host supplies args, runs, and mission state.
if (typeof state === 'undefined') throw new Error('The overnight audit requires a mission.');
const { repository, prs, expiresAt } = args;
if (typeof repository !== 'string' || !/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(repository) ||
    !Array.isArray(prs) || prs.length < 1 || prs.length > 10 ||
    !prs.every(pr => Number.isSafeInteger(pr) && pr > 0) || new Set(prs).size !== prs.length ||
    !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
  throw new Error('Invalid or expired overnight audit grant.');
}
const result = await runs.run('audit', {
  agent: 'pstack-pr-auditor',
  task: `Report current PR status in ${repository} for PR numbers ${prs.join(', ')} only. Name unread checks and missing data. Do not change any PR.`,
});
if (!result.ok || !result.output) throw new Error('The overnight PR audit did not complete.');
const receipt = { repository, prs, runId: result.runId, output: result.output };
await state.set('overnightAudit', receipt);
return receipt;
